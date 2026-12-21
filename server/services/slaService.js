const Notification = require("../models/Notification");
const User = require("../models/User");
const Complaint = require("../models/Complaint");
const Business = require("../models/Business");
const { getAppBaseUrl } = require("./authMailer");
const { logger } = require("./logger");

const DEFAULT_SLA_CONFIG = {
  firstResponseMinutes: {
    low: 1440,
    normal: 480,
    high: 120,
    urgent: 30,
  },
  resolutionMinutes: {
    low: 4320,
    normal: 1440,
    high: 480,
    urgent: 120,
  },
  alertsEnabled: true,
  alertEmail: "",
};

const PRIORITY_KEYS = ["low", "normal", "high", "urgent"];

function positiveMinutesOrDefault(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 1 ? Math.round(num) : fallback;
}

function getEffectiveSlaConfig(business) {
  const raw = business?.slaConfig || {};
  const firstResponseMinutes = {};
  const resolutionMinutes = {};

  for (const key of PRIORITY_KEYS) {
    firstResponseMinutes[key] = positiveMinutesOrDefault(
      raw.firstResponseMinutes?.[key],
      DEFAULT_SLA_CONFIG.firstResponseMinutes[key]
    );
    resolutionMinutes[key] = positiveMinutesOrDefault(
      raw.resolutionMinutes?.[key],
      DEFAULT_SLA_CONFIG.resolutionMinutes[key]
    );
  }

  return {
    firstResponseMinutes,
    resolutionMinutes,
    alertsEnabled: raw.alertsEnabled !== false,
    alertEmail:
      typeof raw.alertEmail === "string" ? raw.alertEmail.trim() : "",
  };
}

function computeSlaDeadlines({ createdAt = new Date(), priority = "normal", business } = {}) {
  const config = getEffectiveSlaConfig(business);
  const key = PRIORITY_KEYS.includes(priority) ? priority : "normal";
  const baseMs = new Date(createdAt).getTime();

  return {
    slaResponseDueAt: new Date(
      baseMs + config.firstResponseMinutes[key] * 60_000
    ),
    slaResolutionDueAt: new Date(
      baseMs + config.resolutionMinutes[key] * 60_000
    ),
  };
}

function toTimestamp(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function roundOneDecimal(value) {
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

function evaluateComplaintSla(complaint, nowInput = new Date(), business = null) {
  const nowMs = toTimestamp(nowInput) ?? Date.now();
  const createdMs = toTimestamp(complaint?.createdAt);
  const firstResponseMs = toTimestamp(
    complaint?.firstResponseAt || complaint?.replySentAt
  );
  const resolvedMs = toTimestamp(
    complaint?.resolvedAt ||
      (complaint?.status === "resolved" ? complaint?.replySentAt : null)
  );

  let responseDueMs = toTimestamp(complaint?.slaResponseDueAt);
  let resolutionDueMs = toTimestamp(complaint?.slaResolutionDueAt);

  if (createdMs !== null && (responseDueMs === null || resolutionDueMs === null)) {
    const computed = computeSlaDeadlines({
      createdAt: createdMs,
      priority: complaint?.priority,
      business,
    });
    if (responseDueMs === null) responseDueMs = computed.slaResponseDueAt.getTime();
    if (resolutionDueMs === null) resolutionDueMs = computed.slaResolutionDueAt.getTime();
  }

  const isResolved = complaint?.status === "resolved";
  const isResponseOverdue =
    !isResolved &&
    firstResponseMs === null &&
    responseDueMs !== null &&
    nowMs > responseDueMs;
  const isResolutionOverdue =
    !isResolved && resolutionDueMs !== null && nowMs > resolutionDueMs;
  const isOverdue = isResponseOverdue || isResolutionOverdue;

  const firstResponseMinutes =
    createdMs !== null && firstResponseMs !== null && firstResponseMs >= createdMs
      ? roundOneDecimal((firstResponseMs - createdMs) / 60_000)
      : null;

  const resolutionMinutes =
    createdMs !== null && resolvedMs !== null && resolvedMs >= createdMs
      ? roundOneDecimal((resolvedMs - createdMs) / 60_000)
      : null;

  const metResponseSla =
    responseDueMs !== null && firstResponseMs !== null
      ? firstResponseMs <= responseDueMs
      : null;

  const metResolutionSla =
    resolutionDueMs !== null && resolvedMs !== null
      ? resolvedMs <= resolutionDueMs
      : null;

  return {
    isResponseOverdue,
    isResolutionOverdue,
    isOverdue,
    breachedKind: isResponseOverdue
      ? "response"
      : isResolutionOverdue
        ? "resolution"
        : null,
    responseDueAt: responseDueMs !== null ? new Date(responseDueMs).toISOString() : null,
    resolutionDueAt: resolutionDueMs !== null ? new Date(resolutionDueMs).toISOString() : null,
    firstResponseMinutes,
    resolutionMinutes,
    metResponseSla,
    metResolutionSla,
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildAlertCopy({ businessName, complaint, kind }) {
  const shortId = complaint?._id ? String(complaint._id).slice(-6).toUpperCase() : "";
  const preview = String(complaint?.message || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const label = businessName || "your workspace";

  if (kind === "abuse_complaint") {
    return {
      title: `Abuse complaint alert${shortId ? ` (#${shortId})` : ""}`,
      message: `${label}: "${preview}${preview.length >= 140 ? "…" : ""}"`,
      subject: `[Compliq Alert] Abuse complaint in ${label}${shortId ? ` (#${shortId})` : ""}`,
    };
  }

  if (kind === "sla_overdue") {
    return {
      title: `SLA overdue${shortId ? ` (#${shortId})` : ""}`,
      message: `${label}: "${preview}${preview.length >= 140 ? "…" : ""}"`,
      subject: `[Compliq Alert] Overdue complaint in ${label}${shortId ? ` (#${shortId})` : ""}`,
    };
  }

  return {
    title: `Urgent complaint alert${shortId ? ` (#${shortId})` : ""}`,
    message: `${label}: "${preview}${preview.length >= 140 ? "…" : ""}"`,
    subject: `[Compliq Alert] Urgent complaint in ${label}${shortId ? ` (#${shortId})` : ""}`,
  };
}

async function sendSlaAlertEmail({ to, businessName, complaint, kind }) {
  if (!to) return { delivered: false, mode: "no_recipient" };

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();
  const { subject, message } = buildAlertCopy({ businessName, complaint, kind });
  const inboxUrl = `${getAppBaseUrl()}/inbox`;
  const text = `${message}\n\nPriority: ${complaint?.priority || "normal"}\nCategory: ${complaint?.issueType || "other"}\n\nReview in Compliq:\n${inboxUrl}`;
  const html = `<p>${escapeHtml(message)}</p><p><strong>Priority:</strong> ${escapeHtml(complaint?.priority || "normal")}<br/><strong>Category:</strong> ${escapeHtml(complaint?.issueType || "other")}</p><p><a href="${escapeHtml(inboxUrl)}">Open Inbox in Compliq</a></p>`;

  if (apiKey && from) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Email provider rejected SLA alert (${response.status}): ${errorText}`
      );
    }

    return { delivered: true, mode: "resend" };
  }

  if (process.env.NODE_ENV === "production") {
    logger.warn({ to, kind }, "sla.alert_email_unconfigured");
    return { delivered: false, mode: "unconfigured" };
  }

  if (process.env.NODE_ENV !== "test") {
    logger.info({ to, kind, subject }, "sla.alert_email_dev_logged");
  }
  return { delivered: true, mode: "console" };
}

function getHighRiskKind(complaint) {
  if (!complaint) return null;
  if (complaint.issueType === "abuse") return "abuse_complaint";
  if (complaint.priority === "urgent") return "urgent_complaint";
  return null;
}

async function notifyHighRiskComplaint({ complaint, business }) {
  const kind = getHighRiskKind(complaint);
  if (!kind || !business?._id) {
    return { notified: false, reason: "not_high_risk" };
  }

  const config = getEffectiveSlaConfig(business);
  if (!config.alertsEnabled) {
    return { notified: false, reason: "alerts_disabled" };
  }

  const recipientIds = new Set();
  if (business.owner) recipientIds.add(String(business.owner));
  if (Array.isArray(business.members)) {
    for (const member of business.members) {
      if (member?.user) recipientIds.add(String(member.user));
    }
  }

  if (recipientIds.size === 0) {
    return { notified: false, reason: "no_recipients" };
  }

  const { title, message } = buildAlertCopy({
    businessName: business.name,
    complaint,
    kind,
  });

  let emailTo = config.alertEmail;
  if (!emailTo && business.owner) {
    try {
      const owner = await User.findById(business.owner).select("email").lean();
      emailTo = owner?.email || "";
    } catch {
      emailTo = "";
    }
  }

  let emailSent = false;
  if (emailTo) {
    try {
      const mailResult = await sendSlaAlertEmail({
        to: emailTo,
        businessName: business.name,
        complaint,
        kind,
      });
      emailSent = Boolean(mailResult?.delivered);
    } catch (err) {
      logger.warn({ err, kind, to: emailTo }, "sla.alert_email_failed");
    }
  }

  let createdCount = 0;
  try {
    const docs = Array.from(recipientIds).map((recipient) => ({
      business: business._id,
      recipient,
      complaint: complaint._id || null,
      kind,
      title,
      message,
      emailSent,
    }));
    await Notification.insertMany(docs, { ordered: false });
    createdCount = docs.length;
  } catch (err) {
    logger.warn({ err, kind }, "sla.notification_insert_failed");
  }

  return {
    notified: createdCount > 0 || emailSent,
    kind,
    recipients: createdCount,
    emailSent,
  };
}

async function syncOverdueNotifications({ userId, businessIds }) {
  if (!userId || !Array.isArray(businessIds) || businessIds.length === 0) {
    return 0;
  }

  try {
    const now = new Date();
    const unresolved = await Complaint.find({
      business: { $in: businessIds },
      status: { $in: ["new", "in_review"] },
      deletedAt: null,
    })
      .select(
        "_id business message issueType priority status createdAt firstResponseAt replySentAt resolvedAt slaResponseDueAt slaResolutionDueAt"
      )
      .sort({ createdAt: 1 })
      .limit(100)
      .lean();

    if (!Array.isArray(unresolved) || unresolved.length === 0) {
      return 0;
    }

    const businesses = await Business.find({ _id: { $in: businessIds } })
      .select("_id name slaConfig")
      .lean();
    const bizMap = new Map(
      (Array.isArray(businesses) ? businesses : []).map((b) => [String(b._id), b])
    );

    const overdue = unresolved.filter((complaint) => {
      const biz = bizMap.get(String(complaint.business));
      if (biz?.slaConfig?.alertsEnabled === false) return false;
      return evaluateComplaintSla(complaint, now, biz).isOverdue;
    });

    if (overdue.length === 0) return 0;

    const existing = await Notification.find({
      recipient: userId,
      kind: "sla_overdue",
      complaint: { $in: overdue.map((c) => c._id) },
    })
      .select("complaint")
      .lean();

    const alreadyAlerted = new Set(
      (Array.isArray(existing) ? existing : []).map((n) => String(n.complaint))
    );

    const toCreate = overdue
      .filter((c) => !alreadyAlerted.has(String(c._id)))
      .map((complaint) => {
        const biz = bizMap.get(String(complaint.business));
        const { title, message } = buildAlertCopy({
          businessName: biz?.name,
          complaint,
          kind: "sla_overdue",
        });
        return {
          business: complaint.business,
          recipient: userId,
          complaint: complaint._id,
          kind: "sla_overdue",
          title,
          message,
          emailSent: false,
        };
      });

    if (toCreate.length > 0) {
      await Notification.insertMany(toCreate, { ordered: false });
    }

    return toCreate.length;
  } catch (err) {
    logger.warn({ err }, "sla.overdue_sync_failed");
    return 0;
  }
}

module.exports = {
  DEFAULT_SLA_CONFIG,
  getEffectiveSlaConfig,
  computeSlaDeadlines,
  evaluateComplaintSla,
  getHighRiskKind,
  sendSlaAlertEmail,
  notifyHighRiskComplaint,
  syncOverdueNotifications,
};
