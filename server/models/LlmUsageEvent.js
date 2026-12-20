const mongoose = require("mongoose");

const llmUsageEventSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      default: null,
      index: true,
    },
    requestId: {
      type: String,
      trim: true,
      maxlength: 128,
      default: "",
    },
    operation: {
      type: String,
      enum: ["analyze_complaint", "regenerate_safe_reply", "other"],
      default: "other",
    },
    model: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    promptTokens: {
      type: Number,
      default: 0,
      min: 0,
    },
    completionTokens: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalTokens: {
      type: Number,
      default: 0,
      min: 0,
    },
    estimatedCostUsd: {
      type: Number,
      default: 0,
      min: 0,
    },
    latencyMs: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ["success", "error"],
      default: "success",
    },
    errorStatusCode: {
      type: Number,
      default: null,
    },
  },
  { timestamps: true }
);

llmUsageEventSchema.index({ owner: 1, createdAt: -1 });
llmUsageEventSchema.index({ owner: 1, business: 1, createdAt: -1 });
llmUsageEventSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 }
);

module.exports = mongoose.model("LlmUsageEvent", llmUsageEventSchema);
