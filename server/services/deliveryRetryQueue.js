const Complaint = require("../models/Complaint");
const Business = require("../models/Business");
const checkReplySafety = require("./replySafety");
const { dispatchOutboundReply } = require("./outboundMailer");
const { logger } = require("./logger");
const { captureException } = require("./sentry");

const MAX_DELIVERY_ATTEMPTS = 3;
const BACKOFF_MS = [10_000, 60_000, 300_000];

const activeTimers = new Map();

function getRetryDelayMs(attemptsSoFar) {
  const idx = Math.min(Math.max(0, attemptsSoFar - 1), BACKOFF_MS.length - 1);
  return BACKOFF_MS[idx];
}

function scheduleDeliveryRetry(complaintId, delayMs, options) {
  const key = String(complaintId);
  if (activeTimers.has(key)) {
    clearTimeout(activeTimers.get(key));
  }

  const timer = setTimeout(() => {
    activeTimers.delete(key);
    attemptLiveDelivery(complaintId, { ...options, isRetry: true }).catch(
      (err) => {
        logger.error(
          { err, complaintId: key },
          "delivery.scheduled_retry_failed"
        );
        captureException(err, { tags: { area: "outbound-delivery" } });
      }
    );
  }, delayMs);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
  activeTimers.set(key, timer);
}

async function attemptLiveDelivery(
  complaintId,
  { channel, markResolved = true, isRetry = false } = {}
) {
  const existing = await Complaint.findById(complaintId).lean();
  if (!existing) {
    return { status: "missing", complaint: null };
  }

  const draft = existing.replyDraft?.trim();
  if (!draft) {
    return {
      status: "failed",
      error: "Add a reply draft before sending",
      statusCode: 400,
      complaint: existing,
    };
  }

  const business = await Business.findById(existing.business)
    .select("_id name refundPolicy")
    .lean();

  try {
    checkReplySafety(draft, {
      refundPolicy: business?.refundPolicy,
      issueType: existing.issueType,
      source: "human",
    });
  } catch {
    return {
      status: "failed",
      error: "Reply draft violates the refund policy and cannot be sent",
      statusCode: 400,
      complaint: existing,
    };
  }

  const targetChannel =
    channel || existing.replySentChannel || existing.source || "other";
  const nextAttemptCount = (existing.replyDeliveryAttempts || 0) + 1;
  const now = new Date();

  try {
    const result = await dispatchOutboundReply({
      complaint: existing,
      business,
      channel: targetChannel,
    });

    const updates = {
      replyStatus: "sent",
      replyApprovedAt: existing.replyApprovedAt || now,
      replySentAt: now,
      replySentChannel: targetChannel,
      firstResponseAt: existing.firstResponseAt || now,
      replyDeliveryStatus: "sent",
      replyDeliveryProvider: result.provider,
      replyDeliveryId: result.externalId,
      replyDeliveryAttempts: nextAttemptCount,
      replyDeliveryError: "",
      replyDeliveryUpdatedAt: now,
      replyDeliveryNextRetryAt: null,
    };
    if (markResolved) {
      updates.status = "resolved";
      updates.resolvedAt = existing.resolvedAt || now;
    }

    const updated = await Complaint.findOneAndUpdate(
      { _id: existing._id },
      { $set: updates },
      { new: true }
    ).lean();

    logger.info(
      {
        complaintId: String(existing._id),
        channel: targetChannel,
        provider: result.provider,
        externalId: result.externalId,
        attempt: nextAttemptCount,
        isRetry,
      },
      "delivery.sent"
    );

    return {
      status: "sent",
      provider: result.provider,
      externalId: result.externalId,
      channel: targetChannel,
      complaint: updated,
    };
  } catch (error) {
    const retryable = Boolean(error.retryable);
    const canRetry = retryable && nextAttemptCount < MAX_DELIVERY_ATTEMPTS;
    const errorMessage = String(error.message || "Delivery failed").slice(0, 1000);
    const delayMs = canRetry ? getRetryDelayMs(nextAttemptCount) : null;
    const nextRetryAt = delayMs ? new Date(Date.now() + delayMs) : null;

    const updated = await Complaint.findOneAndUpdate(
      { _id: existing._id },
      {
        $set: {
          replySentChannel: targetChannel,
          replyDeliveryStatus: canRetry ? "queued" : "failed",
          replyDeliveryProvider:
            targetChannel === "email"
              ? "resend"
              : targetChannel === "whatsapp"
                ? "whatsapp_cloud"
                : "none",
          replyDeliveryAttempts: nextAttemptCount,
          replyDeliveryError: errorMessage,
          replyDeliveryUpdatedAt: now,
          replyDeliveryNextRetryAt: nextRetryAt,
        },
      },
      { new: true }
    ).lean();

    logger.warn(
      {
        complaintId: String(existing._id),
        channel: targetChannel,
        attempt: nextAttemptCount,
        retryable,
        canRetry,
        error: errorMessage,
      },
      "delivery.failed"
    );

    if (canRetry) {
      scheduleDeliveryRetry(existing._id, delayMs, {
        channel: targetChannel,
        markResolved,
      });
    }

    return {
      status: canRetry ? "queued" : "failed",
      retrying: canRetry,
      nextRetryAt,
      error: errorMessage,
      statusCode: error.statusCode || 502,
      channel: targetChannel,
      complaint: updated,
    };
  }
}

module.exports = {
  MAX_DELIVERY_ATTEMPTS,
  getRetryDelayMs,
  attemptLiveDelivery,
};
