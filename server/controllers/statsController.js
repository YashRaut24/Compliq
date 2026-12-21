const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const Complaint = require("../models/Complaint");
const LlmUsageEvent = require("../models/LlmUsageEvent");
const { resolveTenantBusinessIds } = require("../services/tenantScope");
const { evaluateComplaintSla } = require("../services/slaService");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const CATEGORY_VALUES = ["refund", "delay", "abuse", "other"];
const PRIORITY_VALUES = ["low", "normal", "high", "urgent"];
const STATUS_VALUES = ["new", "in_review", "resolved"];
const SENTIMENT_VALUES = ["positive", "neutral", "negative"];
const CHANNEL_VALUES = ["email", "whatsapp", "other"];

const StatsFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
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

function buildTrendSeries(rawTrend, days) {
  const map = new Map();
  if (Array.isArray(rawTrend)) {
    for (const point of rawTrend) {
      if (point && typeof point._id === "string") {
        map.set(point._id, {
          count: Number(point.count) || 0,
          resolved: Number(point.resolved) || 0,
        });
      }
    }
  }

  if (days) {
    const series = [];
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const day = new Date(today.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = day.toISOString().slice(0, 10);
      const existing = map.get(key) || { count: 0, resolved: 0 };
      series.push({ date: key, count: existing.count, resolved: existing.resolved });
    }
    return series;
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, values]) => ({
      date,
      count: values.count,
      resolved: values.resolved,
    }));
}

function emptyStats(days = null) {
  return {
    days,
    total: 0,
    unresolved: 0,
    urgent: 0,
    overdue: 0,
    responseOverdue: 0,
    resolutionOverdue: 0,
    avgFirstResponseMinutes: null,
    avgResolutionMinutes: null,
    slaComplianceRate: null,
    byCategory: fillCounts(CATEGORY_VALUES, []),
    byPriority: fillCounts(PRIORITY_VALUES, []),
    byStatus: fillCounts(STATUS_VALUES, []),
    bySentiment: fillCounts(SENTIMENT_VALUES, []),
    byChannel: fillCounts(CHANNEL_VALUES, []),
    trend: days ? buildTrendSeries([], days) : [],
  };
}

function summarizeSla(slaDocs, now = new Date()) {
  if (!Array.isArray(slaDocs) || slaDocs.length === 0) {
    return {
      overdue: 0,
      responseOverdue: 0,
      resolutionOverdue: 0,
      avgFirstResponseMinutes: null,
      avgResolutionMinutes: null,
      slaComplianceRate: null,
    };
  }

  let overdue = 0;
  let responseOverdue = 0;
  let resolutionOverdue = 0;
  let responseSum = 0;
  let responseCount = 0;
  let resolutionSum = 0;
  let resolutionCount = 0;
  let evaluatedCount = 0;
  let metCount = 0;

  for (const doc of slaDocs) {
    const sla = evaluateComplaintSla(doc, now);
    if (sla.isOverdue) overdue += 1;
    if (sla.isResponseOverdue) responseOverdue += 1;
    if (sla.isResolutionOverdue) resolutionOverdue += 1;

    if (sla.firstResponseMinutes !== null) {
      responseSum += sla.firstResponseMinutes;
      responseCount += 1;
    }
    if (sla.resolutionMinutes !== null) {
      resolutionSum += sla.resolutionMinutes;
      resolutionCount += 1;
    }

    if (sla.metResponseSla !== null) {
      evaluatedCount += 1;
      if (sla.metResponseSla) metCount += 1;
    } else if (sla.metResolutionSla !== null) {
      evaluatedCount += 1;
      if (sla.metResolutionSla) metCount += 1;
    }
  }

  return {
    overdue,
    responseOverdue,
    resolutionOverdue,
    avgFirstResponseMinutes:
      responseCount > 0
        ? Math.round((responseSum / responseCount) * 10) / 10
        : null,
    avgResolutionMinutes:
      resolutionCount > 0
        ? Math.round((resolutionSum / resolutionCount) * 10) / 10
        : null,
    slaComplianceRate:
      evaluatedCount > 0 ? Math.round((metCount / evaluatedCount) * 100) : null,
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
      return res.status(200).json(emptyStats(filters.days ?? null));
    }

    const businessMatch =
      businessIds.length === 1 ? businessIds[0] : { $in: businessIds };
    const matchStage = {
      business: businessMatch,
      deletedAt: null,
    };
    if (filters.days) {
      matchStage.createdAt = {
        $gte: new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000),
      };
    }

    const [stats] = await Complaint.aggregate([
      {
        $match: matchStage,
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
          channels: [
            { $group: { _id: "$source", count: { $sum: 1 } } },
          ],
          trend: [
            {
              $group: {
                _id: {
                  $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
                },
                count: { $sum: 1 },
                resolved: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "resolved"] }, 1, 0],
                  },
                },
              },
            },
            { $sort: { _id: 1 } },
          ],
          slaDocs: [
            {
              $project: {
                priority: 1,
                status: 1,
                createdAt: 1,
                firstResponseAt: 1,
                replySentAt: 1,
                resolvedAt: 1,
                slaResponseDueAt: 1,
                slaResolutionDueAt: 1,
              },
            },
          ],
        },
      },
    ]);

    const overview = stats.overview[0] || {
      total: 0,
      unresolved: 0,
      urgent: 0,
    };
    const slaSummary = summarizeSla(stats.slaDocs);

    res.status(200).json({
      days: filters.days ?? null,
      total: overview.total,
      unresolved: overview.unresolved,
      urgent: overview.urgent,
      ...slaSummary,
      byCategory: fillCounts(CATEGORY_VALUES, stats.categories),
      byPriority: fillCounts(PRIORITY_VALUES, stats.priorities),
      byStatus: fillCounts(STATUS_VALUES, stats.statuses),
      bySentiment: fillCounts(SENTIMENT_VALUES, stats.sentiments),
      byChannel: fillCounts(CHANNEL_VALUES, stats.channels || []),
      trend: buildTrendSeries(stats.trend || [], filters.days),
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