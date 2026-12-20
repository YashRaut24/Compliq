const { z, ZodError } = require("zod");
const mongoose = require("mongoose");
const Business = require("../models/Business");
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
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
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
    };

    if (filters.category) mongoFilter.issueType = filters.category;
    if (filters.urgency) mongoFilter.priority = filters.urgency;
    if (filters.status) mongoFilter.status = filters.status;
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
    const [complaints, total] = await Promise.all([
      Complaint.find(mongoFilter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(filters.limit)
        .lean(),
      Complaint.countDocuments(mongoFilter),
    ]);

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

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: { $in: ownedBusinessIds } },
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!complaint) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    res.status(200).json({ complaint });
  } catch (error) {
    console.error("Failed to update complaint:", error);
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

    const deleted = await Complaint.findOneAndDelete({
      _id: req.params.id,
      business: { $in: ownedBusinessIds },
    }).lean();

    if (!deleted) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    res.status(200).json({ deletedId: String(deleted._id) });
  } catch (error) {
    console.error("Failed to delete complaint:", error);
    res.status(500).json({ message: "Failed to delete complaint" });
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
    } catch {
      return res.status(400).json({
        message: "Reply draft violates the refund policy and cannot be saved",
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
        },
      },
      { new: true, runValidators: true }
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
    } catch {
      return res.status(400).json({
        message: "Reply draft violates the refund policy and cannot be approved",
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

    res.status(200).json({ complaint });
  } catch (error) {
    console.error("Failed to approve complaint reply:", error);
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
    } catch {
      return res.status(400).json({
        message: "Reply draft violates the refund policy and cannot be sent",
      });
    }

    const now = new Date();
    const channel = input.channel || existing.source || "other";
    const updates = {
      replyStatus: "sent",
      replyApprovedAt: existing.replyApprovedAt || now,
      replySentAt: now,
      replySentChannel: channel,
    };

    if (input.markResolved) {
      updates.status = "resolved";
    }

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, business: existing.business },
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    res.status(200).json({
      complaint,
      delivery: {
        channel,
        mode: "recorded",
        sentAt: now,
      },
    });
  } catch (error) {
    console.error("Failed to send complaint reply:", error);
    res.status(500).json({ message: "Failed to record sent reply" });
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
        [404, 429, 502, 503].includes(error.statusCode);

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
