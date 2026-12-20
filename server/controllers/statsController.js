const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const Complaint = require("../models/Complaint");
const LlmUsageEvent = require("../models/LlmUsageEvent");
const { resolveTenantBusinessIds } = require("../services/tenantScope");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const CATEGORY_VALUES = ["refund", "delay", "abuse", "other"];
const PRIORITY_VALUES = ["low", "normal", "high", "urgent"];
const STATUS_VALUES = ["new", "in_review", "resolved"];
const SENTIMENT_VALUES = ["positive", "neutral", "negative"];

const StatsFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
});

const LlmStatsFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
  days: z.coerce.number().int().min(1).max(90).default(30),
});

function fillCounts(values, groups) {
  const counts = Object.fromEntries(values.map((value) => [value, 0]));

  for (const group of groups) {
    if (Object.hasOwn(counts, group._id)) {
      counts[group._id] = group.count;
    }
  }

  return counts;
}

function emptyStats() {
  return {
    total: 0,
    unresolved: 0,
    urgent: 0,
    byCategory: fillCounts(CATEGORY_VALUES, []),
    byPriority: fillCounts(PRIORITY_VALUES, []),
    byStatus: fillCounts(STATUS_VALUES, []),
    bySentiment: fillCounts(SENTIMENT_VALUES, []),
  };
}

exports.getStats = async (req, res) => {
  try {
    const filters = StatsFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    if (businessIds.length === 0) {
      return res.status(200).json(emptyStats());
    }

    const businessMatch =
      businessIds.length === 1 ? businessIds[0] : { $in: businessIds };

    const [stats] = await Complaint.aggregate([
      {
        $match: {
          business: businessMatch,
        },
      },
      {
        $facet: {
          overview: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                unresolved: {
                  $sum: {
                    $cond: [{ $in: ["$status", ["new", "in_review"]] }, 1, 0],
                  },
                },
                urgent: {
                  $sum: { $cond: [{ $eq: ["$priority", "urgent"] }, 1, 0] },
                },
              },
            },
          ],
          categories: [
            { $group: { _id: "$issueType", count: { $sum: 1 } } },
          ],
          priorities: [
            { $group: { _id: "$priority", count: { $sum: 1 } } },
          ],
          statuses: [
            { $group: { _id: "$status", count: { $sum: 1 } } },
          ],
          sentiments: [
            { $group: { _id: "$sentiment", count: { $sum: 1 } } },
          ],
        },
      },
    ]);

    const overview = stats.overview[0] || {
      total: 0,
      unresolved: 0,
      urgent: 0,
    };

    res.status(200).json({
      total: overview.total,
      unresolved: overview.unresolved,
      urgent: overview.urgent,
      byCategory: fillCounts(CATEGORY_VALUES, stats.categories),
      byPriority: fillCounts(PRIORITY_VALUES, stats.priorities),
      byStatus: fillCounts(STATUS_VALUES, stats.statuses),
      bySentiment: fillCounts(SENTIMENT_VALUES, stats.sentiments),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid stats filters",
        errors: error.issues,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    logger.error({ err: error }, "stats.fetch_failed");
    captureException(error, { tags: { area: "stats" } });
    res.status(500).json({ message: "Failed to fetch complaint stats" });
  }
};

exports.getLlmStats = async (req, res) => {
  try {
    const filters = LlmStatsFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    const since = new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000);
    const ownerObjectId = new mongoose.Types.ObjectId(req.user.id);

    const matchStage = {
      owner: ownerObjectId,
      createdAt: { $gte: since },
    };

    if (filters.businessId) {
      matchStage.business =
        businessIds.length === 1 ? businessIds[0] : { $in: businessIds };
    }

    const [summary] = await LlmUsageEvent.aggregate([
      { $match: matchStage },
      {
        $facet: {
          overview: [
            {
              $group: {
                _id: null,
                totalCalls: { $sum: 1 },
                successCalls: {
                  $sum: { $cond: [{ $eq: ["$status", "success"] }, 1, 0] },
                },
                errorCalls: {
                  $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
                },
                promptTokens: { $sum: "$promptTokens" },
                completionTokens: { $sum: "$completionTokens" },
                totalTokens: { $sum: "$totalTokens" },
                estimatedCostUsd: { $sum: "$estimatedCostUsd" },
                avgLatencyMs: { $avg: "$latencyMs" },
              },
            },
          ],
          byModel: [
            {
              $group: {
                _id: "$model",
                calls: { $sum: 1 },
                totalTokens: { $sum: "$totalTokens" },
                estimatedCostUsd: { $sum: "$estimatedCostUsd" },
                avgLatencyMs: { $avg: "$latencyMs" },
              },
            },
          ],
          byOperation: [
            {
              $group: {
                _id: "$operation",
                calls: { $sum: 1 },
                totalTokens: { $sum: "$totalTokens" },
                estimatedCostUsd: { $sum: "$estimatedCostUsd" },
                avgLatencyMs: { $avg: "$latencyMs" },
              },
            },
          ],
        },
      },
    ]);

    const overview = summary?.overview?.[0] || {
      totalCalls: 0,
      successCalls: 0,
      errorCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      avgLatencyMs: 0,
    };

    const roundCost = (n) => Math.round((Number(n) || 0) * 1_000_000) / 1_000_000;
    const roundMs = (n) => Math.round((Number(n) || 0) * 100) / 100;

    return res.status(200).json({
      days: filters.days,
      totalCalls: overview.totalCalls,
      successCalls: overview.successCalls,
      errorCalls: overview.errorCalls,
      promptTokens: overview.promptTokens,
      completionTokens: overview.completionTokens,
      totalTokens: overview.totalTokens,
      estimatedCostUsd: roundCost(overview.estimatedCostUsd),
      avgLatencyMs: roundMs(overview.avgLatencyMs),
      byModel: (summary?.byModel || []).map((item) => ({
        model: item._id,
        calls: item.calls,
        totalTokens: item.totalTokens,
        estimatedCostUsd: roundCost(item.estimatedCostUsd),
        avgLatencyMs: roundMs(item.avgLatencyMs),
      })),
      byOperation: (summary?.byOperation || []).map((item) => ({
        operation: item._id,
        calls: item.calls,
        totalTokens: item.totalTokens,
        estimatedCostUsd: roundCost(item.estimatedCostUsd),
        avgLatencyMs: roundMs(item.avgLatencyMs),
      })),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid LLM stats filters",
        errors: error.issues,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    logger.error({ err: error }, "stats.llm_fetch_failed");
    captureException(error, { tags: { area: "llm-stats" } });
    return res.status(500).json({ message: "Failed to fetch LLM usage stats" });
  }
};