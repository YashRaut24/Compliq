const { z } = require("zod");
const mongoose = require("mongoose");
const Complaint = require("../models/Complaint");
const {
  DEFAULT_REFUND_POLICY,
  analyzeComplaint,
  regenerateSafeReply,
} = require("../analysis");
const checkReplySafety = require("./replySafety");
const { findOwnedBusiness } = require("./tenantScope");
const { runWithRequestContext } = require("./logger");
const {
  computeSlaDeadlines,
  notifyHighRiskComplaint,
} = require("./slaService");

const ComplaintInputSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId"),
  message: z.string().trim().min(1).max(5000),
  source: z.enum(["whatsapp", "email", "other"]).default("other"),
  customerContact: z.string().trim().max(254).optional(),
});

function pipelineError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function safeFallbackReply(analysis) {
  if (analysis.issueType === "abuse" && analysis.priority === "urgent") {
    return "Thank you for alerting us. We take immediate safety concerns seriously and have flagged your report for urgent review. If anyone is in immediate danger, please contact local emergency services right away.";
  }

  if (analysis.issueType === "refund") {
    return "Thank you for reaching out. We have received your billing or refund request, and our team will review it and follow up with you shortly.";
  }

  if (analysis.issueType === "delay") {
    return "Thank you for contacting us. We apologize for the delay and have flagged your message for our team to check the status and follow up with you.";
  }

  return "Thank you for reaching out. We have received your message and our team will review it and follow up with you shortly.";
}

async function resolveSafeReplyDraft({ message, refundPolicy, analysis }) {
  const safetyOptions = {
    refundPolicy,
    issueType: analysis.issueType,
    source: "ai",
  };

  try {
    checkReplySafety(analysis.replyDraft, safetyOptions);
    return analysis.replyDraft;
  } catch (safetyError) {
    try {
      const regenerated = await regenerateSafeReply({
        message,
        refundPolicy,
        analysis,
        violationReason: safetyError.message,
      });
      checkReplySafety(regenerated, safetyOptions);
      return regenerated;
    } catch {
      const fallback = safeFallbackReply(analysis);
      checkReplySafety(fallback, safetyOptions);
      return fallback;
    }
  }
}

async function processComplaint(input, ownerId) {
  if (!ownerId) {
    throw pipelineError("Authentication required", 401);
  }

  const parsed = ComplaintInputSchema.parse(input);
  const normalizedMessage = parsed.message.replace(/\r\n?/g, "\n").trim();

  const business = await findOwnedBusiness(ownerId, parsed.businessId);

  if (!business) {
    throw pipelineError("Business not found", 404);
  }

  const refundPolicy =
    typeof business.refundPolicy === "string" && business.refundPolicy.trim()
      ? business.refundPolicy.trim()
      : DEFAULT_REFUND_POLICY;

  // analyzeComplaint drafts the reply and validates the model output with Zod.
  const { analysis, safeReplyDraft } = await runWithRequestContext(
    { userId: String(ownerId), businessId: String(business._id) },
    async () => {
      const result = await analyzeComplaint(normalizedMessage, refundPolicy);
      const reply = await resolveSafeReplyDraft({
        message: normalizedMessage,
        refundPolicy,
        analysis: result,
      });
      return { analysis: result, safeReplyDraft: reply };
    }
  );

  const createdAt = new Date();
  const deadlines = computeSlaDeadlines({
    createdAt,
    priority: analysis.priority,
    business,
  });

  const complaint = await Complaint.create({
    business: business._id,
    message: normalizedMessage,
    source: parsed.source,
    customerContact: parsed.customerContact || "",
    intakeChannel: "manual",
    ...analysis,
    replyDraft: safeReplyDraft,
    status: "new",
    slaResponseDueAt: deadlines.slaResponseDueAt,
    slaResolutionDueAt: deadlines.slaResolutionDueAt,
  });

  await notifyHighRiskComplaint({ complaint, business }).catch(() => {});

  return complaint;
}

async function processInboundComplaint(
  { message, source = "other", customerContact = "", intakeChannel = "public_form", externalMessageId = null },
  business
) {
  if (!business || !business._id) {
    throw pipelineError("Business not found", 404);
  }

  const normalizedMessage = String(message || "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!normalizedMessage) {
    throw pipelineError("Complaint message is required", 400);
  }

  const trimmedMessage = normalizedMessage.slice(0, 5000);
  const trimmedContact = String(customerContact || "").trim().slice(0, 254);
  const cleanExternalId = externalMessageId
    ? String(externalMessageId).trim().slice(0, 255)
    : null;

  if (cleanExternalId) {
    const existing = await Complaint.findOne({
      business: business._id,
      externalMessageId: cleanExternalId,
    }).lean();
    if (existing) {
      return { complaint: existing, duplicate: true };
    }
  }

  const refundPolicy =
    typeof business.refundPolicy === "string" && business.refundPolicy.trim()
      ? business.refundPolicy.trim()
      : DEFAULT_REFUND_POLICY;

  const { analysis, safeReplyDraft } = await runWithRequestContext(
    {
      userId: business.owner ? String(business.owner) : undefined,
      businessId: String(business._id),
    },
    async () => {
      const result = await analyzeComplaint(trimmedMessage, refundPolicy);
      const reply = await resolveSafeReplyDraft({
        message: trimmedMessage,
        refundPolicy,
        analysis: result,
      });
      return { analysis: result, safeReplyDraft: reply };
    }
  );

  try {
    const createdAt = new Date();
    const deadlines = computeSlaDeadlines({
      createdAt,
      priority: analysis.priority,
      business,
    });

    const complaint = await Complaint.create({
      business: business._id,
      message: trimmedMessage,
      source,
      customerContact: trimmedContact,
      intakeChannel,
      externalMessageId: cleanExternalId,
      ...analysis,
      replyDraft: safeReplyDraft,
      status: "new",
      slaResponseDueAt: deadlines.slaResponseDueAt,
      slaResolutionDueAt: deadlines.slaResolutionDueAt,
    });
    await notifyHighRiskComplaint({ complaint, business }).catch(() => {});
    return { complaint, duplicate: false };
  } catch (error) {
    if (error?.code === 11000 && cleanExternalId) {
      const existing = await Complaint.findOne({
        business: business._id,
        externalMessageId: cleanExternalId,
      }).lean();
      if (existing) {
        return { complaint: existing, duplicate: true };
      }
    }
    throw error;
  }
}

module.exports = {
  processComplaint,
  processInboundComplaint,
  safeFallbackReply,
  resolveSafeReplyDraft,
};
