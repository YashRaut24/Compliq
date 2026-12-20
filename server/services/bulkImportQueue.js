const { ZodError } = require("zod");
const BulkImportJob = require("../models/BulkImportJob");
const { processComplaint } = require("./complaintPipeline");
const { logger } = require("./logger");
const { captureException } = require("./sentry");

const pendingQueue = [];
let workerRunning = false;

function serializeBulkJob(job) {
  return {
    id: String(job._id || job.id),
    filename: job.filename || "complaints.csv",
    status: job.status,
    total: job.total,
    processed: job.processed,
    succeeded: job.succeeded,
    failed: job.failed,
    results: Array.isArray(job.results) ? job.results : [],
    error: job.error || "",
    startedAt: job.startedAt || null,
    completedAt: job.completedAt || null,
    createdAt: job.createdAt || null,
    updatedAt: job.updatedAt || null,
  };
}

function buildRowInput(row) {
  const input = {
    businessId: row.businessId,
    message: row.message,
  };
  if (row.source !== undefined && row.source !== null) {
    input.source = row.source;
  }
  if (row.customerContact !== undefined && row.customerContact !== null) {
    input.customerContact = row.customerContact;
  }
  return input;
}

async function runBulkImportJob(jobId) {
  const job = await BulkImportJob.findOneAndUpdate(
    { _id: jobId, status: "queued" },
    { $set: { status: "processing", startedAt: new Date() } },
    { new: true }
  )
    .select("+rows")
    .lean();

  if (!job) {
    return null;
  }

  const rows = Array.isArray(job.rows) ? job.rows : [];
  let succeeded = job.succeeded || 0;
  let failed = job.failed || 0;
  let processed = job.processed || 0;

  try {
    for (let index = processed; index < rows.length; index += 1) {
      const currentState = await BulkImportJob.findById(jobId)
        .select("status")
        .lean();
      if (!currentState || currentState.status === "cancelled") {
        return currentState;
      }

      const rowItem = rows[index];
      const rowNumber = rowItem.row ?? index + 2;
      let resultEntry;

      try {
        const complaint = await processComplaint(
          buildRowInput(rowItem),
          job.owner
        );
        succeeded += 1;
        resultEntry = {
          row: rowNumber,
          success: true,
          complaintId: complaint._id,
          error: null,
        };
      } catch (error) {
        failed += 1;
        const validationMessage =
          error instanceof ZodError
            ? error.issues.map((issue) => issue.message).join("; ")
            : null;
        const expectedFailure =
          error instanceof ZodError ||
          [404, 429, 502, 503].includes(error?.statusCode);

        if (!expectedFailure) {
          logger.error(
            { err: error, jobId: String(jobId), row: rowNumber },
            "bulk_queue.row_failed"
          );
          captureException(error, {
            tags: { area: "bulk-queue" },
            extra: { jobId: String(jobId), row: rowNumber },
          });
        }

        resultEntry = {
          row: rowNumber,
          success: false,
          complaintId: null,
          error:
            validationMessage ||
            (expectedFailure ? error.message : "Failed to process complaint"),
        };
      }

      processed += 1;
      await BulkImportJob.updateOne(
        { _id: jobId },
        {
          $inc: {
            processed: 1,
            ...(resultEntry.success ? { succeeded: 1 } : { failed: 1 }),
          },
          $push: { results: resultEntry },
        }
      );
    }

    const finalState = await BulkImportJob.findById(jobId)
      .select("status")
      .lean();
    if (!finalState || finalState.status === "cancelled") {
      return finalState;
    }

    const finalStatus =
      failed === 0
        ? "completed"
        : succeeded > 0
          ? "completed_with_errors"
          : "failed";

    return BulkImportJob.findByIdAndUpdate(
      jobId,
      {
        $set: {
          status: finalStatus,
          rows: [],
          completedAt: new Date(),
        },
      },
      { new: true }
    ).lean();
  } catch (error) {
    logger.error({ err: error, jobId: String(jobId) }, "bulk_queue.job_crashed");
    captureException(error, {
      tags: { area: "bulk-queue" },
      extra: { jobId: String(jobId) },
    });
    return BulkImportJob.findByIdAndUpdate(
      jobId,
      {
        $set: {
          status: "failed",
          error: "Unexpected error while processing CSV job.",
          rows: [],
          completedAt: new Date(),
        },
      },
      { new: true }
    ).lean();
  }
}

async function pumpQueue() {
  if (workerRunning) return;
  workerRunning = true;

  try {
    while (pendingQueue.length > 0) {
      const nextJobId = pendingQueue.shift();
      try {
        await runBulkImportJob(nextJobId);
      } catch (error) {
        logger.error(
          { err: error, jobId: String(nextJobId) },
          "bulk_queue.execute_failed"
        );
        captureException(error, {
          tags: { area: "bulk-queue" },
          extra: { jobId: String(nextJobId) },
        });
      }
    }
  } finally {
    workerRunning = false;
    if (pendingQueue.length > 0) {
      setImmediate(pumpQueue);
    }
  }
}

function enqueueBulkJob(jobId) {
  const normalizedId = String(jobId);
  if (!pendingQueue.includes(normalizedId)) {
    pendingQueue.push(normalizedId);
  }
  setImmediate(pumpQueue);
}

async function recoverPendingBulkJobs() {
  await BulkImportJob.updateMany(
    { status: "processing" },
    { $set: { status: "queued" } }
  );

  const queuedJobs = await BulkImportJob.find({ status: "queued" })
    .sort({ createdAt: 1 })
    .select("_id")
    .lean();

  for (const job of queuedJobs) {
    enqueueBulkJob(job._id);
  }

  return queuedJobs.length;
}

module.exports = {
  serializeBulkJob,
  runBulkImportJob,
  enqueueBulkJob,
  recoverPendingBulkJobs,
};
