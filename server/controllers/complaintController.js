const { z, ZodError } = require("zod");
const mongoose = require("mongoose");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const BulkImportJob = require("../models/BulkImportJob");
const ComplaintActivity = require("../models/ComplaintActivity");
const User = require("../models/User");
const { processComplaint, safeFallbackReply } = require("../services/complaintPipeline");
const {
  DEFAULT_REFUND_POLICY,
  regenerateSafeReply,
} = require("../analysis");
const { parseComplaintCsv } = require("../services/complaintCsv");
const {
  serializeBulkJob,
  enqueueBulkJob,
} = require("../services/bulkImportQueue");
const { getDeliveryCapabilities } = require("../services/outboundMailer");
const { attemptLiveDelivery } = require("../services/deliveryRetryQueue");
const { recordComplaintActivity } = require("../services/auditLog");
const {
  computeSlaDeadlines,
  evaluateComplaintSla,
} = require("../services/slaService");
const {
  sanitizeOriginalName,
  resolveSafeFilePath,
} = require("../services/attachmentStorage");
const { isBusinessMember } = require("./teamController");
const fs = require("node:fs");
const checkReplySafety = require("../services/replySafety");
const {
  getOwnedBusinessIds,
  resolveTenantBusinessIds,
} = require("../services/tenantScope");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const ComplaintFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
  category: z.enum(["refund", "delay", "abuse", "other"]).optional(),
  urgency: z.enum(["low", "normal", "high", "urgent"]).optional(),
  status: z.enum(["new", "in_review", "resolved"]).optional(),
  search: z.string().trim().max(200).optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
  sort: z.enum(["newest", "oldest", "urgent", "overdue"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const BulkActionSchema = z.strictObject({
  ids: z
    .array(
      z
        .string()
        .trim()
        .refine((id) => mongoose.isValidObjectId(id), "Invalid complaint ID")
    )
    .min(1, "Select at least one complaint")
    .max(100, "Maximum 100 complaints per bulk action"),
  action: z.enum(["resolve", "reopen", "delete", "restore"]),
});

const ComplaintTriageSchema = z
  .strictObject({
    status: z.enum(["new", "in_review", "resolved"]).optional(),
    issueType: z.enum(["refund", "delay", "abuse", "other"]).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    customerContact: z.string().trim().max(254).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one triage field is required",
  });

const SendReplySchema = z.strictObject({
  channel: z.enum(["email", "whatsapp", "other"]).optional(),
  markResolved: z.boolean().default(true),
  mode: z.enum(["recorded", "live"]).default("recorded"),
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPagination(page, limit, total) {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

async function findOwnedComplaint(complaintId, userId) {
  const ownedBusinessIds = await getOwnedBusinessIds(userId);
  if (ownedBusinessIds.length === 0) {
    return null;
  }

  return Complaint.findOne({
    _id: complaintId,
    business: { $in: ownedBusinessIds },
    deletedAt: null,
  }).lean();
}

exports.getComplaints = async (req, res) => {
  try {
    const filters = ComplaintFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    if (businessIds.length === 0) {
      return res.status(200).json({
        complaints: [],
        pagination: buildPagination(filters.page, filters.limit, 0),
      });
    }

    const mongoFilter = {
      business:
        businessIds.length === 1 ? businessIds[0] : { $in: businessIds },
      deletedAt: null,
    };

    if (filters.category) mongoFilter.issueType = filters.category;
    if (filters.urgency) mongoFilter.priority = filters.urgency;
    if (filters.status) mongoFilter.status = filters.status;
    if (filters.days) {
      mongoFilter.createdAt = {
        $gte: new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000),
      };
    }
    if (filters.search) {
      const searchRegex = new RegExp(escapeRegExp(filters.search), "i");
      mongoFilter.$or = [
        { message: searchRegex },
        { replyDraft: searchRegex },
        { issueType: searchRegex },
        { source: searchRegex },
        { customerContact: searchRegex },
      ];
    }

    const skip = (filters.page - 1) * filters.limit;
    let rawComplaints;
    let total;

    if (filters.sort === "urgent") {
      const [docs, count] = await Promise.all([
        Complaint.aggregate([
          { $match: mongoFilter },
          {
            $addFields: {
              _priorityRank: {
                $switch: {
                  branches: [
                    { case: { $eq: ["$priority", "urgent"] }, then: 4 },
                    { case: { $eq: ["$priority", "high"] }, then: 3 },
                    { case: { $eq: ["$priority", "normal"] }, then: 2 },
                    { case: { $eq: ["$priority", "low"] }, then: 1 },
                  ],
                  default: 0,
                },
              },
            },
          },
          { $sort: { _priorityRank: -1, createdAt: -1 } },
          { $skip: skip },
          { $limit: filters.limit },
          { $project: { _priorityRank: 0 } },
        ]),
        Complaint.countDocuments(mongoFilter),
      ]);
      rawComplaints = docs;
      total = count;
    } else {
      const sortSpec =
        filters.sort === "oldest"
          ? { createdAt: 1 }
          : filters.sort === "overdue"
            ? { slaResponseDueAt: 1, createdAt: 1 }
            : { createdAt: -1 };
      [rawComplaints, total] = await Promise.all([
        Complaint.find(mongoFilter)
          .sort(sortSpec)
          .skip(skip)
          .limit(filters.limit)
          .lean(),
        Complaint.countDocuments(mongoFilter),
      ]);
    }

    const now = new Date();
    const complaints = rawComplaints.map((complaint) => ({
      ...complaint,
      sla: evaluateComplaintSla(complaint, now),
    }));

    res.status(200).json({
      complaints,
      pagination: buildPagination(filters.page, filters.limit, total),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid complaint filters",
        errors: error.issues,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    logger.error({ err: error }, "complaints.list_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to fetch complaints" });
  }
};

exports.createComplaint = async (req, res) => {
  try {
    const complaint = await processComplaint(req.body, req.user.id);
    res.status(201).json({ complaint });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid complaint data",
        errors: error.issues,
      });
    }

    const statusCode = error.statusCode || 500;
    if (statusCode === 500) {
      logger.error({ err: error }, "complaints.create_failed");
      captureException(error, { tags: { area: "complaints" } });
    }

    res.status(statusCode).json({
      message:
        statusCode === 500 ? "Failed to process complaint" : error.message,
    });
  }
};

exports.updateComplaint = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let updates;
  try {
    updates = ComplaintTriageSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid complaint update",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const ownedBusinessIds = await getOwnedBusinessIds(req.user.id);
    if (ownedBusinessIds.length === 0) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const setUpdates = { ...updates };
    const now = new Date();
    if (updates.status === "resolved") {
      setUpdates.resolvedAt = now;
    } else if (updates.status === "new" || updates.status === "in_review") {
      setUpdates.resolvedAt = null;
    }

    if (updates.priority) {
      try {
        const current = await Complaint.findOne({
          _id: req.params.id,
          business: { $in: ownedBusinessIds },
        })
          .select("business createdAt firstResponseAt status")
          .lean();
        if (current && current.status !== "resolved") {
          const business = await Business.findById(current.business)
            .select("slaConfig")
            .lean();
          const deadlines = computeSlaDeadlines({
            createdAt: current.createdAt || now,
            priority: updates.priority,
            business,
          });
          setUpdates.slaResolutionDueAt = deadlines.slaResolutionDueAt;
          if (!current.firstResponseAt) {
            setUpdates.slaResponseDueAt = deadlines.slaResponseDueAt;
          }
        }
      } catch {
        // Proceed with triage update if optional SLA recalculation lookup fails.
      }
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: { $in: ownedBusinessIds } },
      { $set: setUpdates },
      { new: true, runValidators: true }
    ).lean();

    if (!complaint) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "triage_updated",
      details: updates,
    });

    res.status(200).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.update_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to update complaint" });
  }
};

exports.deleteComplaint = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  try {
    const ownedBusinessIds = await getOwnedBusinessIds(req.user.id);
    if (ownedBusinessIds.length === 0) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const now = new Date();
    const deleted =
      req.query?.permanent === "true"
        ? await Complaint.findOneAndDelete({
            _id: req.params.id,
            business: { $in: ownedBusinessIds },
          }).lean()
        : await Complaint.findOneAndUpdate(
            {
              _id: req.params.id,
              business: { $in: ownedBusinessIds },
              deletedAt: null,
            },
            { $set: { deletedAt: now, deletedBy: req.user.id } },
            { new: true }
          ).lean();

    if (!deleted) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    recordComplaintActivity({
      complaintId: deleted._id,
      businessId: deleted.business,
      actor: req.user,
      action: "complaint_deleted",
      details: { softDelete: req.query?.permanent !== "true" },
    });

    res.status(200).json({
      deletedId: String(deleted._id),
      softDeleted: req.query?.permanent !== "true",
      deletedAt: req.query?.permanent === "true" ? null : now,
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.delete_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to delete complaint" });
  }
};

exports.restoreComplaint = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  try {
    const ownedBusinessIds = await getOwnedBusinessIds(req.user.id);
    if (ownedBusinessIds.length === 0) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const restored = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: { $in: ownedBusinessIds } },
      { $set: { deletedAt: null, deletedBy: null } },
      { new: true }
    ).lean();

    if (!restored) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    recordComplaintActivity({
      complaintId: restored._id,
      businessId: restored.business,
      actor: req.user,
      action: "complaint_restored",
    });

    return res.status(200).json({
      complaint: {
        ...restored,
        sla: evaluateComplaintSla(restored, new Date()),
      },
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.restore_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to restore complaint" });
  }
};

exports.bulkActionComplaints = async (req, res) => {
  let input;
  try {
    input = BulkActionSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid bulk action request",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const ownedBusinessIds = await getOwnedBusinessIds(req.user.id);
    if (ownedBusinessIds.length === 0) {
      return res.status(200).json({ action: input.action, modifiedCount: 0, ids: [] });
    }

    const objectIds = input.ids.map((id) => new mongoose.Types.ObjectId(id));
    const now = new Date();
    let filter = {
      _id: { $in: objectIds },
      business: { $in: ownedBusinessIds },
    };
    let setUpdate;

    if (input.action === "resolve") {
      filter.deletedAt = null;
      setUpdate = { status: "resolved", resolvedAt: now };
    } else if (input.action === "reopen") {
      filter.deletedAt = null;
      setUpdate = { status: "in_review", resolvedAt: null };
    } else if (input.action === "delete") {
      filter.deletedAt = null;
      setUpdate = { deletedAt: now, deletedBy: req.user.id };
    } else {
      setUpdate = { deletedAt: null, deletedBy: null };
    }

    const result = await Complaint.updateMany(filter, { $set: setUpdate });

    return res.status(200).json({
      action: input.action,
      modifiedCount: result?.modifiedCount ?? 0,
      ids: input.ids,
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.bulk_action_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to run bulk action" });
  }
};

async function getBusinessRefundPolicy(businessId) {
  if (!businessId) return undefined;
  const business = await Business.findById(businessId)
    .select("refundPolicy")
    .lean();
  return business?.refundPolicy;
}

exports.updateComplaintReply = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let replyDraft;
  try {
    ({ replyDraft } = z.strictObject({
      replyDraft: z.string().trim().min(1).max(2000),
    }).parse(req.body));
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid reply draft",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const refundPolicy = await getBusinessRefundPolicy(existing.business);
    try {
      checkReplySafety(replyDraft, {
        refundPolicy,
        issueType: existing.issueType,
        source: "human",
      });
    } catch (safetyError) {
      return res.status(400).json({
        message:
          safetyError?.message ||
          "Reply draft violates the refund policy and cannot be saved",
        code: safetyError?.code || "POLICY_VIOLATION",
        offendingPhrase: safetyError?.offendingPhrase || null,
      });
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      {
        $set: {
          replyDraft,
          replyStatus: "draft",
          replyApprovedAt: null,
          replySentAt: null,
          replySentChannel: null,
          replyDeliveryStatus: "none",
          replyDeliveryProvider: "none",
          replyDeliveryId: null,
          replyDeliveryAttempts: 0,
          replyDeliveryError: "",
          replyDeliveryUpdatedAt: null,
          replyDeliveryNextRetryAt: null,
        },
      },
      { new: true, runValidators: true }
    ).lean();

    if (!complaint) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "reply_edited",
    });

    res.status(200).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.reply_update_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to update reply draft" });
  }
};

exports.regenerateComplaintReply = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let tone = "empathetic";
  try {
    ({ tone } = z
      .strictObject({
        tone: z.enum(["empathetic", "formal", "brief"]).default("empathetic"),
      })
      .parse(req.body ?? {}));
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid tone option. Choose empathetic, formal, or brief.",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const rawPolicy = await getBusinessRefundPolicy(existing.business);
    const refundPolicy =
      typeof rawPolicy === "string" && rawPolicy.trim()
        ? rawPolicy.trim()
        : DEFAULT_REFUND_POLICY;
    const analysis = {
      issueType: existing.issueType || "other",
      priority: existing.priority || "normal",
      sentiment: existing.sentiment || "neutral",
    };
    const safetyOptions = {
      refundPolicy,
      issueType: analysis.issueType,
      source: "ai",
    };

    let nextDraft = "";
    let usedFallback = false;

    try {
      const generated = await regenerateSafeReply({
        message: existing.message,
        refundPolicy,
        analysis,
        tone,
      });
      checkReplySafety(generated, safetyOptions);
      nextDraft = generated;
    } catch (error) {
      if (error?.statusCode === 429 || error?.statusCode === 503) {
        return res.status(error.statusCode).json({
          message: error.message || "AI service is temporarily unavailable.",
        });
      }
      nextDraft = safeFallbackReply(analysis);
      usedFallback = true;
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      {
        $set: {
          replyDraft: nextDraft,
          replyStatus: "draft",
          replyApprovedAt: null,
          replySentAt: null,
          replySentChannel: null,
          replyDeliveryStatus: "none",
          replyDeliveryProvider: "none",
          replyDeliveryId: null,
          replyDeliveryAttempts: 0,
          replyDeliveryError: "",
          replyDeliveryUpdatedAt: null,
          replyDeliveryNextRetryAt: null,
        },
      },
      { new: true, runValidators: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "reply_regenerated",
      details: { tone, usedFallback },
    });

    return res.status(200).json({ complaint, tone, usedFallback });
  } catch (error) {
    logger.error({ err: error }, "complaints.reply_regenerate_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to regenerate reply draft" });
  }
};

exports.approveComplaintReply = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const draft = existing.replyDraft?.trim();
    if (!draft) {
      return res
        .status(400)
        .json({ message: "Add a reply draft before approving" });
    }

    const refundPolicy = await getBusinessRefundPolicy(existing.business);
    try {
      checkReplySafety(draft, {
        refundPolicy,
        issueType: existing.issueType,
        source: "human",
      });
    } catch (safetyError) {
      return res.status(400).json({
        message:
          safetyError?.message ||
          "Reply draft violates the refund policy and cannot be approved",
        code: safetyError?.code || "POLICY_VIOLATION",
        offendingPhrase: safetyError?.offendingPhrase || null,
      });
    }

    const now = new Date();
    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      {
        $set: {
          replyStatus: "approved",
          replyApprovedAt: now,
        },
      },
      { new: true, runValidators: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "reply_approved",
    });

    res.status(200).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.reply_approve_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to approve reply draft" });
  }
};

exports.sendComplaintReply = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let input;
  try {
    input = SendReplySchema.parse(req.body ?? {});
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid reply delivery options",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const draft = existing.replyDraft?.trim();
    if (!draft) {
      return res
        .status(400)
        .json({ message: "Add a reply draft before sending" });
    }

    const refundPolicy = await getBusinessRefundPolicy(existing.business);
    try {
      checkReplySafety(draft, {
        refundPolicy,
        issueType: existing.issueType,
        source: "human",
      });
    } catch (safetyError) {
      return res.status(400).json({
        message:
          safetyError?.message ||
          "Reply draft violates the refund policy and cannot be sent",
        code: safetyError?.code || "POLICY_VIOLATION",
        offendingPhrase: safetyError?.offendingPhrase || null,
      });
    }

    const now = new Date();
    const channel = input.channel || existing.source || "other";

    if (input.mode === "live") {
      const outcome = await attemptLiveDelivery(existing._id, {
        channel,
        markResolved: input.markResolved,
      });

      if (outcome.status === "sent") {
        return res.status(200).json({
          complaint: outcome.complaint,
          delivery: {
            channel,
            mode: "live",
            provider: outcome.provider,
            externalId: outcome.externalId,
            status: "sent",
            sentAt: outcome.complaint?.replySentAt || now,
          },
        });
      }

      if (outcome.status === "queued") {
        return res.status(202).json({
          complaint: outcome.complaint,
          message: "Temporary delivery issue — retry scheduled automatically.",
          delivery: {
            channel,
            mode: "live",
            status: "queued",
            retrying: true,
            nextRetryAt: outcome.nextRetryAt,
            error: outcome.error,
          },
        });
      }

      return res.status(outcome.statusCode || 502).json({
        message: outcome.error || "Live delivery failed",
        complaint: outcome.complaint,
      });
    }

    const updates = {
      replyStatus: "sent",
      replyApprovedAt: existing.replyApprovedAt || now,
      replySentAt: now,
      replySentChannel: channel,
      firstResponseAt: existing.firstResponseAt || now,
      replyDeliveryStatus: "recorded",
      replyDeliveryProvider: "manual",
      replyDeliveryError: "",
      replyDeliveryUpdatedAt: now,
      replyDeliveryNextRetryAt: null,
    };

    if (input.markResolved) {
      updates.status = "resolved";
      updates.resolvedAt = existing.resolvedAt || now;
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      {
        $set: updates,
        $push: {
          thread: {
            sender: "team",
            authorName: req.user.name || req.user.email || "Team",
            body: draft,
            channel,
            createdAt: now,
          },
        },
      },
      { new: true, runValidators: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "reply_sent",
      details: { channel, mode: "recorded", markResolved: input.markResolved },
    });

    res.status(200).json({
      complaint,
      delivery: {
        channel,
        mode: "recorded",
        sentAt: now,
      },
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.reply_send_failed");
    captureException(error, { tags: { area: "complaints" } });
    res.status(500).json({ message: "Failed to record sent reply" });
  }
};

exports.getDeliveryCapabilities = (_req, res) => {
  return res.status(200).json({
    capabilities: getDeliveryCapabilities(),
  });
};

exports.retryComplaintDelivery = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const channel = existing.replySentChannel || existing.source || "other";
    const outcome = await attemptLiveDelivery(existing._id, {
      channel,
      markResolved: true,
      isRetry: true,
    });

    if (outcome.status === "sent") {
      return res.status(200).json({
        complaint: outcome.complaint,
        delivery: {
          channel,
          mode: "live",
          provider: outcome.provider,
          externalId: outcome.externalId,
          status: "sent",
        },
      });
    }

    if (outcome.status === "queued") {
      return res.status(202).json({
        complaint: outcome.complaint,
        message: "Retry queued due to a temporary provider error.",
      });
    }

    return res.status(outcome.statusCode || 502).json({
      message: outcome.error || "Retry delivery failed",
      complaint: outcome.complaint,
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.reply_retry_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to retry delivery" });
  }
};

exports.uploadComplaints = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "CSV file is required" });
  }

  let rows;
  try {
    rows = parseComplaintCsv(req.file.buffer);
  } catch (error) {
    return res.status(400).json({
      message: "Invalid CSV file",
      error: error.message,
    });
  }

  try {
    const job = await BulkImportJob.create({
      owner: req.user.id,
      filename: String(req.file.originalname || "complaints.csv").slice(0, 255),
      status: "queued",
      total: rows.length,
      processed: 0,
      succeeded: 0,
      failed: 0,
      rows: rows.map((row, index) => ({
        row: index + 2, // Row 1 contains the CSV headers.
        businessId: row.businessId,
        message: row.message,
        source: row.source,
        customerContact: row.customerContact,
      })),
      results: [],
    });

    enqueueBulkJob(job._id);

    return res.status(202).json({
      job: serializeBulkJob(job),
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.bulk_enqueue_failed");
    captureException(error, { tags: { area: "bulk-import" } });
    return res.status(500).json({ message: "Failed to queue CSV import" });
  }
};

exports.getBulkImportJobs = async (req, res) => {
  try {
    const jobs = await BulkImportJob.find({ owner: req.user.id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    return res.status(200).json({
      jobs: jobs.map(serializeBulkJob),
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.bulk_list_failed");
    captureException(error, { tags: { area: "bulk-import" } });
    return res.status(500).json({ message: "Failed to load bulk import jobs" });
  }
};

exports.getBulkImportJob = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.jobId)) {
    return res.status(400).json({ message: "Invalid job ID" });
  }

  try {
    const job = await BulkImportJob.findOne({
      _id: req.params.jobId,
      owner: req.user.id,
    }).lean();

    if (!job) {
      return res.status(404).json({ message: "Bulk import job not found" });
    }

    return res.status(200).json({
      job: serializeBulkJob(job),
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.bulk_get_failed");
    captureException(error, { tags: { area: "bulk-import" } });
    return res.status(500).json({ message: "Failed to load bulk import job" });
  }
};

exports.cancelBulkImportJob = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.jobId)) {
    return res.status(400).json({ message: "Invalid job ID" });
  }

  try {
    const existing = await BulkImportJob.findOne({
      _id: req.params.jobId,
      owner: req.user.id,
    })
      .select("status")
      .lean();

    if (!existing) {
      return res.status(404).json({ message: "Bulk import job not found" });
    }

    if (existing.status !== "queued" && existing.status !== "processing") {
      return res.status(409).json({
        message: "This job has already finished and cannot be cancelled.",
      });
    }

    const cancelled = await BulkImportJob.findOneAndUpdate(
      {
        _id: req.params.jobId,
        owner: req.user.id,
        status: { $in: ["queued", "processing"] },
      },
      {
        $set: {
          status: "cancelled",
          rows: [],
          completedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    if (!cancelled) {
      return res.status(409).json({
        message: "This job has already finished and cannot be cancelled.",
      });
    }

    return res.status(200).json({
      job: serializeBulkJob(cancelled),
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.bulk_cancel_failed");
    captureException(error, { tags: { area: "bulk-import" } });
    return res.status(500).json({ message: "Failed to cancel bulk import job" });
  }
};

exports.assignComplaint = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let input;
  try {
    input = z
      .strictObject({
        assignedTo: z
          .string()
          .trim()
          .refine((id) => mongoose.isValidObjectId(id), "Invalid user ID")
          .nullable(),
      })
      .parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid assignee",
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    let assigneeName = "Unassigned";
    if (input.assignedTo) {
      const business = await Business.findById(existing.business)
        .select("_id owner members")
        .lean();
      if (!business || !isBusinessMember(business, input.assignedTo)) {
        return res.status(400).json({
          message: "Assigned user is not a member of this workspace",
        });
      }
      const user = await User.findById(input.assignedTo)
        .select("_id name email")
        .lean();
      if (!user) {
        return res.status(400).json({ message: "Assigned user not found" });
      }
      assigneeName = user.name || user.email;
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      { $set: { assignedTo: input.assignedTo } },
      { new: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "assigned",
      details: { assignedTo: input.assignedTo, assignedToName: assigneeName },
    });

    return res.status(200).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.assign_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to assign complaint" });
  }
};

exports.addInternalNote = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let input;
  try {
    input = z
      .strictObject({
        text: z.string().trim().min(1, "Note cannot be empty").max(2000),
      })
      .parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid internal note",
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const note = {
      author: req.user.id,
      authorName: req.user.name || req.user.email || "Team member",
      text: input.text,
      createdAt: new Date(),
    };

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      { $push: { internalNotes: note } },
      { new: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "note_added",
      details: { preview: input.text.slice(0, 120) },
    });

    return res.status(201).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.note_add_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to add internal note" });
  }
};

exports.getComplaintActivity = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const activities = await ComplaintActivity.find({
      complaint: existing._id,
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.status(200).json({
      activity: activities.map((item) => ({
        id: String(item._id),
        action: item.action,
        actorName: item.actorName || "System",
        details: item.details || {},
        createdAt: item.createdAt,
      })),
    });
  } catch (error) {
    logger.error({ err: error }, "complaints.activity_fetch_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to load activity log" });
  }
};

const ThreadMessageSchema = z.strictObject({
  sender: z.enum(["customer", "team"]),
  body: z.string().trim().min(1, "Message cannot be empty").max(5000),
  channel: z.enum(["email", "whatsapp", "other"]).optional(),
  authorName: z.string().trim().max(120).optional(),
  markResolved: z.boolean().optional(),
});

exports.addThreadMessage = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  let input;
  try {
    input = ThreadMessageSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid thread message",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    if (input.sender === "team") {
      const refundPolicy = await getBusinessRefundPolicy(existing.business);
      try {
        checkReplySafety(input.body, {
          refundPolicy,
          issueType: existing.issueType,
          source: "human",
        });
      } catch (safetyError) {
        return res.status(400).json({
          message:
            safetyError?.message ||
            "Reply violates the refund policy and cannot be posted",
          code: safetyError?.code || "POLICY_VIOLATION",
          offendingPhrase: safetyError?.offendingPhrase || null,
        });
      }
    }

    const now = new Date();
    const channel = input.channel || existing.source || "other";
    const entry = {
      sender: input.sender,
      authorName:
        input.authorName ||
        (input.sender === "team"
          ? req.user.name || req.user.email || "Team"
          : existing.customerContact || "Customer"),
      body: input.body,
      channel,
      createdAt: now,
    };

    const setFields = {};
    let reopened = false;

    if (input.sender === "customer") {
      setFields.lastCustomerReplyAt = now;
      if (existing.status === "resolved") {
        setFields.status = "in_review";
        setFields.reopenedAt = now;
        setFields.resolvedAt = null;
        reopened = true;
      }
    } else {
      if (!existing.firstResponseAt) {
        setFields.firstResponseAt = now;
      }
      if (input.markResolved) {
        setFields.status = "resolved";
        setFields.resolvedAt = existing.resolvedAt || now;
      }
    }

    const updateDoc = { $push: { thread: entry } };
    if (Object.keys(setFields).length > 0) {
      updateDoc.$set = setFields;
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      updateDoc,
      { new: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "thread_message_added",
      details: { sender: input.sender, channel },
    });

    if (reopened) {
      recordComplaintActivity({
        complaintId: complaint._id,
        businessId: complaint.business,
        actor: req.user,
        action: "complaint_reopened",
        details: { reason: "customer_follow_up" },
      });
    }

    return res.status(201).json({ complaint, reopened });
  } catch (error) {
    logger.error({ err: error }, "complaints.thread_add_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to add message to thread" });
  }
};

exports.uploadAttachment = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ message: "Invalid complaint ID" });
  }

  if (!req.file) {
    return res.status(400).json({ message: "Attachment file is required" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      fs.unlink(req.file.path, () => {});
      return res.status(404).json({ message: "Complaint not found" });
    }

    if ((existing.attachments || []).length >= 10) {
      fs.unlink(req.file.path, () => {});
      return res
        .status(400)
        .json({ message: "Maximum 10 attachments per complaint." });
    }

    const attachmentMeta = {
      filename: req.file.filename,
      originalName: sanitizeOriginalName(req.file.originalname),
      mimeType: req.file.mimetype,
      size: req.file.size,
      uploadedBy: req.user.id,
      createdAt: new Date(),
    };

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      { $push: { attachments: attachmentMeta } },
      { new: true }
    ).lean();

    recordComplaintActivity({
      complaintId: complaint._id,
      businessId: complaint.business,
      actor: req.user,
      action: "attachment_uploaded",
      details: {
        originalName: attachmentMeta.originalName,
        mimeType: attachmentMeta.mimeType,
        size: attachmentMeta.size,
      },
    });

    return res.status(201).json({ complaint });
  } catch (error) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    logger.error({ err: error }, "complaints.attachment_upload_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to upload attachment" });
  }
};

exports.downloadAttachment = async (req, res) => {
  if (
    !mongoose.isValidObjectId(req.params.id) ||
    !mongoose.isValidObjectId(req.params.attachmentId)
  ) {
    return res.status(400).json({ message: "Invalid ID" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const attachment = (existing.attachments || []).find(
      (item) => String(item._id) === String(req.params.attachmentId)
    );
    if (!attachment) {
      return res.status(404).json({ message: "Attachment not found" });
    }

    const safePath = resolveSafeFilePath(attachment.filename);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ message: "Attachment file unavailable" });
    }

    const isImage = attachment.mimeType.startsWith("image/");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader(
      "Content-Disposition",
      `${isImage ? "inline" : "attachment"}; filename="${sanitizeOriginalName(attachment.originalName)}"`
    );
    return res.sendFile(safePath);
  } catch (error) {
    logger.error({ err: error }, "complaints.attachment_download_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to download attachment" });
  }
};

exports.deleteAttachment = async (req, res) => {
  if (
    !mongoose.isValidObjectId(req.params.id) ||
    !mongoose.isValidObjectId(req.params.attachmentId)
  ) {
    return res.status(400).json({ message: "Invalid ID" });
  }

  try {
    const existing = await findOwnedComplaint(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const attachment = (existing.attachments || []).find(
      (item) => String(item._id) === String(req.params.attachmentId)
    );
    if (!attachment) {
      return res.status(404).json({ message: "Attachment not found" });
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      { $pull: { attachments: { _id: attachment._id } } },
      { new: true }
    ).lean();

    const safePath = resolveSafeFilePath(attachment.filename);
    if (safePath) {
      fs.unlink(safePath, () => {});
    }

    return res.status(200).json({ complaint });
  } catch (error) {
    logger.error({ err: error }, "complaints.attachment_delete_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to delete attachment" });
  }
};


const CSV_EXPORT_HEADERS = [
  "id",
  "createdAt",
  "source",
  "intakeChannel",
  "issueType",
  "priority",
  "sentiment",
  "status",
  "customerContact",
  "message",
  "replyDraft",
  "replyStatus",
  "firstResponseAt",
  "resolvedAt",
];

function neutralizeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = value instanceof Date ? value.toISOString() : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

exports.exportComplaintsCsv = async (req, res) => {
  try {
    const filters = ComplaintFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    let complaints = [];
    if (businessIds.length > 0) {
      const mongoFilter = {
        business:
          businessIds.length === 1 ? businessIds[0] : { $in: businessIds },
        deletedAt: null,
      };
      if (filters.category) mongoFilter.issueType = filters.category;
      if (filters.urgency) mongoFilter.priority = filters.urgency;
      if (filters.status) mongoFilter.status = filters.status;
      if (filters.days) {
        mongoFilter.createdAt = {
          $gte: new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000),
        };
      }
      if (filters.search) {
        const searchRegex = new RegExp(escapeRegExp(filters.search), "i");
        mongoFilter.$or = [
          { message: searchRegex },
          { replyDraft: searchRegex },
          { issueType: searchRegex },
          { source: searchRegex },
          { customerContact: searchRegex },
        ];
      }

      complaints = await Complaint.find(mongoFilter)
        .sort({ createdAt: -1 })
        .limit(5000)
        .lean();
    }

    const lines = [CSV_EXPORT_HEADERS.join(",")];
    for (const item of complaints) {
      const row = [
        item._id,
        item.createdAt,
        item.source || "other",
        item.intakeChannel || "manual",
        item.issueType || "other",
        item.priority || "normal",
        item.sentiment || "neutral",
        item.status || "new",
        item.customerContact || "",
        item.message || "",
        item.replyDraft || "",
        item.replyStatus || "draft",
        item.firstResponseAt || item.replySentAt || "",
        item.resolvedAt || "",
      ];
      lines.push(row.map(neutralizeCsvCell).join(","));
    }

    const csv = `\uFEFF${lines.join("\r\n")}\r\n`;
    const suffix = filters.days ? `-${filters.days}d` : "";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="compliq-complaints${suffix}.csv"`
    );
    return res.status(200).send(csv);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid export filters",
        errors: error.issues,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    logger.error({ err: error }, "complaints.export_failed");
    captureException(error, { tags: { area: "complaints" } });
    return res.status(500).json({ message: "Failed to export complaints CSV" });
  }
};
