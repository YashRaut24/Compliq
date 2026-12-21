const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");
const { getAppBaseUrl } = require("../services/authMailer");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const ComplaintActivity = require("../models/ComplaintActivity");
const Notification = require("../models/Notification");
const WorkspaceInvite = require("../models/WorkspaceInvite");
const LlmUsageEvent = require("../models/LlmUsageEvent");

function slugifyBusinessName(name) {
  const base = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "business";
}

function generateSlug(name) {
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${slugifyBusinessName(name)}-${suffix}`;
}

function generateWebhookSecret() {
  return crypto.randomBytes(24).toString("hex");
}

function buildApiBaseUrl(req) {
  const explicit = process.env.API_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  const host = req.get?.("host") || req.headers?.host || `localhost:${process.env.PORT || 3000}`;
  const protocol = req.protocol || "http";
  return `${protocol}://${host}`;
}

const PriorityMinutesSchema = z.strictObject({
  low: z.coerce.number().int().min(1).max(43200),
  normal: z.coerce.number().int().min(1).max(43200),
  high: z.coerce.number().int().min(1).max(43200),
  urgent: z.coerce.number().int().min(1).max(43200),
});

const SlaConfigSchema = z.strictObject({
  firstResponseMinutes: PriorityMinutesSchema.optional(),
  resolutionMinutes: PriorityMinutesSchema.optional(),
  alertsEnabled: z.boolean().optional(),
  alertEmail: z
    .string()
    .trim()
    .max(254)
    .refine((val) => !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: "Invalid alert email address",
    })
    .optional(),
});

const ReplyTemplateSchema = z.strictObject({
  title: z.string().trim().min(1, "Template title is required").max(80),
  issueType: z
    .enum(["all", "refund", "delay", "abuse", "other"])
    .default("all"),
  body: z.string().trim().min(1, "Template body is required").max(2000),
});

const BusinessInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  industry: z.string().trim().max(120).default(""),
  refundPolicy: z.string().trim().max(2000).default(""),
  publicFormEnabled: z.boolean().default(true),
  slaConfig: SlaConfigSchema.optional(),
  replyTemplates: z.array(ReplyTemplateSchema).max(30).optional(),
});

const BusinessUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    industry: z.string().trim().max(120).optional(),
    refundPolicy: z.string().trim().max(2000).optional(),
    publicFormEnabled: z.boolean().optional(),
    slaConfig: SlaConfigSchema.optional(),
    replyTemplates: z.array(ReplyTemplateSchema).max(30).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one business field is required",
  });

exports.getBusinesses = async (req, res) => {
  try {
    const businesses = await Business.find({ owner: req.user.id })
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({ businesses });
  } catch (error) {
    logger.error({ err: error }, "business.list_failed");
    captureException(error, { tags: { area: "business" } });
    res.status(500).json({ message: "Failed to fetch businesses" });
  }
};

exports.getBusiness = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  try {
    const business = await Business.findOne({
      _id: req.params.id,
      owner: req.user.id,
    }).lean();

    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }

    res.status(200).json({ business });
  } catch (error) {
    logger.error({ err: error }, "business.fetch_failed");
    captureException(error, { tags: { area: "business" } });
    res.status(500).json({ message: "Failed to fetch business" });
  }
};

exports.createBusiness = async (req, res) => {
  try {
    const input = BusinessInputSchema.parse(req.body);
    const business = await Business.create({
      ...input,
      owner: req.user.id,
      slug: generateSlug(input.name),
      inboundWebhookSecret: generateWebhookSecret(),
    });
    const safeBusiness = business.toObject ? business.toObject() : { ...business };
    delete safeBusiness.inboundWebhookSecret;
    res.status(201).json({ business: safeBusiness });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid business profile",
        errors: error.issues,
      });
    }

    logger.error({ err: error }, "business.create_failed");
    captureException(error, { tags: { area: "business" } });
    res.status(500).json({ message: "Failed to create business" });
  }
};

exports.updateBusiness = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  let input;
  try {
    input = BusinessUpdateSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid business profile",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const business = await Business.findOneAndUpdate(
      { _id: req.params.id, owner: req.user.id },
      { $set: input },
      { new: true, runValidators: true },
    ).lean();

    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }

    res.status(200).json({ business });
  } catch (error) {
    logger.error({ err: error }, "business.update_failed");
    captureException(error, { tags: { area: "business" } });
    res.status(500).json({ message: "Failed to update business" });
  }
};

function formatInboundConfig(req, business) {
  const appBase = getAppBaseUrl();
  const apiBase = buildApiBaseUrl(req);
  return {
    slug: business.slug,
    publicFormEnabled: business.publicFormEnabled !== false,
    publicFormUrl: `${appBase}/submit/${business.slug}`,
    emailWebhookUrl: `${apiBase}/api/webhooks/email/${business.slug}`,
    whatsappWebhookUrl: `${apiBase}/api/webhooks/whatsapp/${business.slug}`,
    webhookSecret: business.inboundWebhookSecret || "",
  };
}

exports.getInboundConfig = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  try {
    let business = await Business.findOne({
      _id: req.params.id,
      owner: req.user.id,
    })
      .select("+inboundWebhookSecret")
      .lean();

    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }

    const backfill = {};
    if (!business.slug) backfill.slug = generateSlug(business.name);
    if (!business.inboundWebhookSecret) {
      backfill.inboundWebhookSecret = generateWebhookSecret();
    }
    if (business.publicFormEnabled === undefined) {
      backfill.publicFormEnabled = true;
    }

    if (Object.keys(backfill).length > 0) {
      business = await Business.findOneAndUpdate(
        { _id: business._id, owner: req.user.id },
        { $set: backfill },
        { new: true }
      )
        .select("+inboundWebhookSecret")
        .lean();
    }

    return res.status(200).json({ inbound: formatInboundConfig(req, business) });
  } catch (error) {
    logger.error({ err: error }, "business.inbound_config_failed");
    captureException(error, { tags: { area: "business" } });
    return res.status(500).json({ message: "Failed to load inbound settings" });
  }
};

exports.deleteBusiness = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  try {
    const deleted = await Business.findOneAndDelete({
      _id: req.params.id,
      owner: req.user.id,
    }).lean();

    if (!deleted) {
      return res.status(404).json({ message: "Business not found" });
    }

    const businessId = deleted._id;
    await Promise.allSettled([
      Complaint.deleteMany({ business: businessId }),
      ComplaintActivity.deleteMany({ business: businessId }),
      Notification.deleteMany({ business: businessId }),
      WorkspaceInvite.deleteMany({ business: businessId }),
      LlmUsageEvent.deleteMany({ business: businessId }),
    ]);

    return res.status(200).json({ deletedId: String(businessId) });
  } catch (error) {
    logger.error({ err: error }, "business.delete_failed");
    captureException(error, { tags: { area: "business" } });
    return res.status(500).json({ message: "Failed to delete business" });
  }
};

exports.rotateWebhookSecret = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  try {
    const newSecret = generateWebhookSecret();
    const existing = await Business.findOne({
      _id: req.params.id,
      owner: req.user.id,
    })
      .select("_id name slug publicFormEnabled")
      .lean();

    if (!existing) {
      return res.status(404).json({ message: "Business not found" });
    }

    const updates = { inboundWebhookSecret: newSecret };
    if (!existing.slug) {
      updates.slug = generateSlug(existing.name);
    }

    const business = await Business.findOneAndUpdate(
      { _id: existing._id, owner: req.user.id },
      { $set: updates },
      { new: true }
    )
      .select("+inboundWebhookSecret")
      .lean();

    return res.status(200).json({ inbound: formatInboundConfig(req, business) });
  } catch (error) {
    logger.error({ err: error }, "business.rotate_secret_failed");
    captureException(error, { tags: { area: "business" } });
    return res.status(500).json({ message: "Failed to rotate webhook secret" });
  }
};