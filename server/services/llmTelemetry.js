const mongoose = require("mongoose");
const LlmUsageEvent = require("../models/LlmUsageEvent");
const { logger, getRequestContext } = require("./logger");

// Approximate USD per 1M tokens for common Groq-hosted models.
const MODEL_PRICING_PER_1M = {
  "llama-3.3-70b-versatile": { input: 0.59, output: 0.79 },
  "llama-3.1-8b-instant": { input: 0.05, output: 0.08 },
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
};

function getPricingForModel(model) {
  const envInput = Number(process.env.GROQ_INPUT_COST_PER_1M);
  const envOutput = Number(process.env.GROQ_OUTPUT_COST_PER_1M);
  if (
    Number.isFinite(envInput) &&
    envInput >= 0 &&
    Number.isFinite(envOutput) &&
    envOutput >= 0
  ) {
    return { input: envInput, output: envOutput };
  }

  return MODEL_PRICING_PER_1M[model] || { input: 0.59, output: 0.79 };
}

function estimateLlmCostUsd(model, promptTokens = 0, completionTokens = 0) {
  const pricing = getPricingForModel(model);
  const safePrompt = Math.max(0, Number(promptTokens) || 0);
  const safeCompletion = Math.max(0, Number(completionTokens) || 0);
  const cost =
    (safePrompt / 1_000_000) * pricing.input +
    (safeCompletion / 1_000_000) * pricing.output;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function toObjectIdOrNull(value) {
  if (!value) return null;
  const str = String(value);
  return mongoose.isValidObjectId(str) ? new mongoose.Types.ObjectId(str) : null;
}

function recordLlmUsage({
  model,
  promptTokens = 0,
  completionTokens = 0,
  totalTokens,
  latencyMs = 0,
  status = "success",
  errorStatusCode = null,
  operation,
  ownerId,
  businessId,
}) {
  const ctx = getRequestContext();
  const resolvedOperation = operation || ctx.llmOperation || "other";
  const resolvedOwner = ownerId || ctx.userId || null;
  const resolvedBusiness = businessId || ctx.businessId || null;
  const resolvedRequestId = ctx.requestId || "";

  const safePrompt = Math.max(0, Number(promptTokens) || 0);
  const safeCompletion = Math.max(0, Number(completionTokens) || 0);
  const safeTotal =
    totalTokens !== undefined
      ? Math.max(0, Number(totalTokens) || 0)
      : safePrompt + safeCompletion;
  const safeLatency = Math.max(0, Math.round((Number(latencyMs) || 0) * 100) / 100);
  const estimatedCostUsd = estimateLlmCostUsd(model, safePrompt, safeCompletion);

  const eventPayload = {
    model: String(model || "unknown"),
    operation: resolvedOperation,
    promptTokens: safePrompt,
    completionTokens: safeCompletion,
    totalTokens: safeTotal,
    estimatedCostUsd,
    latencyMs: safeLatency,
    status,
    errorStatusCode: errorStatusCode || null,
  };

  if (status === "error") {
    logger.warn(eventPayload, "llm.call");
  } else {
    logger.info(eventPayload, "llm.call");
  }

  // Persist asynchronously when MongoDB is connected so telemetry never breaks requests.
  if (mongoose.connection.readyState === 1) {
    Promise.resolve()
      .then(() =>
        LlmUsageEvent.create({
          owner: toObjectIdOrNull(resolvedOwner),
          business: toObjectIdOrNull(resolvedBusiness),
          requestId: resolvedRequestId,
          ...eventPayload,
        })
      )
      .catch((error) => {
        logger.warn({ err: error }, "llm.telemetry_persist_failed");
      });
  }

  return eventPayload;
}

module.exports = {
  MODEL_PRICING_PER_1M,
  estimateLlmCostUsd,
  recordLlmUsage,
};
