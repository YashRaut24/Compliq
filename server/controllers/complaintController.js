const { z, ZodError } = require("zod");
const mongoose = require("mongoose");
const Complaint = require("../models/Complaint");
const { processComplaint } = require("../services/complaintPipeline");
const { parseComplaintCsv } = require("../services/complaintCsv");
const checkReplySafety = require("../services/replySafety");
const {
  getOwnedBusinessIds,
  resolveTenantBusinessIds,
} = require("../services/tenantScope");

const ComplaintFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
  category: z.enum(["refund", "delay", "abuse", "other"]).optional(),
  urgency: z.enum(["low", "normal", "high", "urgent"]).optional(),
  status: z.enum(["new", "in_review", "resolved"]).optional(),
});

exports.getComplaints = async (req, res) => {
  try {
    const filters = ComplaintFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    if (businessIds.length === 0) {
      return res.status(200).json({ complaints: [] });
    }

    const mongoFilter = {
      business:
        businessIds.length === 1 ? businessIds[0] : { $in: businessIds },
    };

    if (filters.category) mongoFilter.issueType = filters.category;
    if (filters.urgency) mongoFilter.priority = filters.urgency;
    if (filters.status) mongoFilter.status = filters.status;

    const complaints = await Complaint.find(mongoFilter)
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({ complaints });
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

    console.error("Failed to fetch complaints:", error);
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
      console.error("Failed to process complaint:", error);
    }

    res.status(statusCode).json({
      message:
        statusCode === 500 ? "Failed to process complaint" : error.message,
    });
  }
};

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
    checkReplySafety(replyDraft);
  } catch {
    return res.status(400).json({
      message: "Reply draft violates the refund policy and cannot be saved",
    });
  }

  try {
    const ownedBusinessIds = await getOwnedBusinessIds(req.user.id);
    if (ownedBusinessIds.length === 0) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: { $in: ownedBusinessIds } },
      { $set: { replyDraft } },
      { new: true, runValidators: true },
    ).lean();

    if (!complaint) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    res.status(200).json({ complaint });
  } catch (error) {
    console.error("Failed to update complaint reply:", error);
    res.status(500).json({ message: "Failed to update reply draft" });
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

  const results = [];
  let succeeded = 0;

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2; // Row 1 contains the CSV headers.

    try {
      const complaint = await processComplaint(row, req.user.id);
      succeeded += 1;

      results.push({
        row: rowNumber,
        success: true,
        complaintId: complaint._id,
      });
    } catch (error) {
      const validationMessage =
        error instanceof ZodError
          ? error.issues.map((issue) => issue.message).join("; ")
          : null;

      const expectedFailure =
        error instanceof ZodError ||
        [404, 502].includes(error.statusCode);

      if (!expectedFailure) {
        console.error(`Failed to process CSV row ${rowNumber}:`, error);
      }

      results.push({
        row: rowNumber,
        success: false,
        error: validationMessage ||
          (expectedFailure ? error.message : "Failed to process complaint"),
      });
    }
  }

  res.status(200).json({
    total: rows.length,
    succeeded,
    failed: rows.length - succeeded,
    results,
  });
};