const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");
const Business = require("../models/Business");

const BusinessInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  industry: z.string().trim().max(120).default(""),
  refundPolicy: z.string().trim().max(2000).default(""),
});

const BusinessUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    industry: z.string().trim().max(120).optional(),
    refundPolicy: z.string().trim().max(2000).optional(),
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
    });
    res.status(201).json({ business });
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