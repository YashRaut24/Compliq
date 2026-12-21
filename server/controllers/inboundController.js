const crypto = require("node:crypto");
const { z, ZodError } = require("zod");
const Business = require("../models/Business");
const Complaint = require("../models/Complaint");
const { processInboundComplaint } = require("../services/complaintPipeline");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const SlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]+$/, "Invalid business link")
  .max(100);

const PublicComplaintSchema = z.strictObject({
  message: z.string().trim().min(5, "Please describe your issue (at least 5 characters)").max(5000),
  customerContact: z.string().trim().max(254).optional(),
  source: z.enum(["email", "whatsapp", "other"]).default("other"),
  captchaToken: z.string().trim().max(4096).optional(),
  // Honeypot field — legitimate users never fill this.
  website: z.string().max(500).optional(),
});

function timingSafeMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyMetaSignature(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) return false;
  if (typeof signatureHeader !== "string" || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const provided = signatureHeader.slice("sha256=".length).trim();
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  return timingSafeMatch(provided, expected);
}

async function verifyTurnstileCaptcha(token, remoteIp) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { ok: true, skipped: true };
  }

  if (!token) {
    return { ok: false, reason: "Please complete the CAPTCHA verification." };
  }

  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set("remoteip", remoteIp);

  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    }
  );

  if (!response.ok) {
    return { ok: false, reason: "CAPTCHA verification service is temporarily unavailable." };
  }

  const data = await response.json();
  if (!data?.success) {
    return { ok: false, reason: "CAPTCHA verification failed. Please try again." };
  }

  return { ok: true, skipped: false };
}

function extractEmailWebhookFields(body) {
  const data = body?.data && typeof body.data === "object" ? body.data : body;
  const rawFrom = data?.from || data?.sender || data?.From || "";
  const emailMatch = String(rawFrom).match(/<([^>]+)>/);
  const from = (emailMatch ? emailMatch[1] : String(rawFrom)).trim();

  const subject = String(data?.subject || data?.Subject || "").trim();
  const textBody = String(
    data?.text || data?.TextBody || data?.body || data?.plain || ""
  ).trim();
  const htmlBody = String(data?.html || data?.HtmlBody || "").replace(/<[^>]+>/g, " ").trim();
  const content = textBody || htmlBody;
  const message = subject && content ? `${subject}\n\n${content}` : content || subject;
  const messageId =
    data?.message_id ||
    data?.messageId ||
    data?.MessageID ||
    data?.email_id ||
    null;

  return {
    from,
    message,
    messageId: messageId ? String(messageId).trim() : null,
  };
}

function extractWhatsAppMessages(body) {
  const extracted = [];
  const entries = Array.isArray(body?.entry) ? body.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const messages = Array.isArray(change?.value?.messages)
        ? change.value.messages
        : [];
      for (const msg of messages) {
        if (msg?.type === "text" && typeof msg?.text?.body === "string") {
          const sender = msg.from ? `+${String(msg.from).replace(/^\+/, "")}` : "";
          extracted.push({
            externalMessageId: msg.id ? String(msg.id) : null,
            customerContact: sender,
            message: msg.text.body.trim(),
          });
        }
      }
    }
  }

  return extracted;
}

exports.getPublicBusiness = async (req, res) => {
  let slug;
  try {
    slug = SlugSchema.parse(req.params.slug);
  } catch {
    return res.status(404).json({ message: "Business complaint form not found" });
  }

  try {
    const business = await Business.findOne({ slug })
      .select("name industry slug publicFormEnabled")
      .lean();

    if (!business || business.publicFormEnabled === false) {
      return res.status(404).json({ message: "Business complaint form not found" });
    }

    return res.status(200).json({
      business: {
        name: business.name,
        industry: business.industry || "",
        slug: business.slug,
        turnstileSiteKey: process.env.TURNSTILE_SITE_KEY?.trim() || "",
      },
    });
  } catch (error) {
    logger.error({ err: error }, "public.business_fetch_failed");
    captureException(error, { tags: { area: "public-intake" } });
    return res.status(500).json({ message: "Could not load complaint form" });
  }
};

exports.submitPublicComplaint = async (req, res) => {
  let slug;
  try {
    slug = SlugSchema.parse(req.params.slug);
  } catch {
    return res.status(404).json({ message: "Business complaint form not found" });
  }

  let input;
  try {
    input = PublicComplaintSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid complaint details",
        errors: error.issues,
      });
    }
    throw error;
  }

  // Silently accept honeypot submissions without persisting or calling the LLM.
  if (input.website && input.website.trim() !== "") {
    return res.status(201).json({
      referenceId: crypto.randomBytes(3).toString("hex"),
      message: "Thank you — your complaint has been received and our team will review it shortly.",
    });
  }

  try {
    const business = await Business.findOne({ slug })
      .select("_id owner name refundPolicy slug publicFormEnabled")
      .lean();

    if (!business || business.publicFormEnabled === false) {
      return res.status(404).json({ message: "Business complaint form not found" });
    }

    const captcha = await verifyTurnstileCaptcha(input.captchaToken, req.ip);
    if (!captcha.ok) {
      return res.status(400).json({ message: captcha.reason });
    }

    const { complaint } = await processInboundComplaint(
      {
        message: input.message,
        source: input.source,
        customerContact: input.customerContact || "",
        intakeChannel: "public_form",
      },
      business
    );

    return res.status(201).json({
      referenceId: String(complaint._id).slice(-6),
      message: "Thank you — your complaint has been received and our team will review it shortly.",
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode === 500) {
      logger.error({ err: error }, "public.complaint_submit_failed");
      captureException(error, { tags: { area: "public-intake" } });
    }
    return res.status(statusCode).json({
      message:
        statusCode === 500
          ? "Could not submit your complaint right now. Please try again."
          : error.message,
    });
  }
};

exports.receiveEmailWebhook = async (req, res) => {
  let slug;
  try {
    slug = SlugSchema.parse(req.params.slug);
  } catch {
    return res.status(404).json({ message: "Webhook target not found" });
  }

  try {
    const business = await Business.findOne({ slug })
      .select("_id owner name refundPolicy slug +inboundWebhookSecret")
      .lean();

    if (!business) {
      return res.status(404).json({ message: "Webhook target not found" });
    }

    const expectedSecret =
      business.inboundWebhookSecret || process.env.INBOUND_WEBHOOK_SECRET?.trim() || "";
    const authHeader = req.headers.authorization;
    const providedSecret =
      req.headers["x-webhook-secret"] ||
      (typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "");

    if (!expectedSecret || !timingSafeMatch(String(providedSecret), expectedSecret)) {
      return res.status(401).json({ message: "Invalid webhook secret" });
    }

    const emailData = extractEmailWebhookFields(req.body);
    if (!emailData.message) {
      return res.status(400).json({ message: "Email webhook payload contains no message text" });
    }

    // Match explicit complaint reference (#<6 hex chars>) to append to an existing thread and reopen if resolved.
    const refMatch = emailData.message.match(/#([a-f0-9]{6})\b/i);
    if (refMatch) {
      const suffix = refMatch[1].toLowerCase();
      const candidates = await Complaint.find({
        business: business._id,
        ...(emailData.from ? { customerContact: emailData.from } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("_id status externalMessageId thread")
        .lean();

      const matched = candidates.find((c) =>
        String(c._id).toLowerCase().endsWith(suffix)
      );
      if (matched) {
        const now = new Date();
        const shouldReopen = matched.status === "resolved";
        await Complaint.findOneAndUpdate(
          { _id: matched._id, business: business._id },
          {
            $push: {
              thread: {
                sender: "customer",
                authorName: emailData.from || "Customer",
                body: emailData.message.slice(0, 5000),
                channel: "email",
                createdAt: now,
              },
            },
            $set: {
              lastCustomerReplyAt: now,
              ...(shouldReopen
                ? { status: "in_review", reopenedAt: now, resolvedAt: null }
                : {}),
            },
          }
        );

        return res.status(200).json({
          accepted: true,
          threaded: true,
          reopened: shouldReopen,
          complaintId: String(matched._id),
        });
      }
    }

    const { complaint, duplicate } = await processInboundComplaint(
      {
        message: emailData.message,
        source: "email",
        customerContact: emailData.from,
        intakeChannel: "webhook_email",
        externalMessageId: emailData.messageId,
      },
      business
    );

    return res.status(duplicate ? 200 : 201).json({
      accepted: true,
      duplicate,
      complaintId: String(complaint._id),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode === 500) {
      logger.error({ err: error }, "webhook.email_failed");
      captureException(error, { tags: { area: "webhook-email" } });
    }
    return res.status(statusCode).json({
      message: statusCode === 500 ? "Failed to process email webhook" : error.message,
    });
  }
};

exports.verifyWhatsAppWebhook = async (req, res) => {
  let slug;
  try {
    slug = SlugSchema.parse(req.params.slug);
  } catch {
    return res.status(404).send("Not found");
  }

  try {
    const business = await Business.findOne({ slug })
      .select("_id slug +inboundWebhookSecret")
      .lean();

    if (!business) {
      return res.status(404).send("Not found");
    }

    const mode = req.query["hub.mode"];
    const verifyToken = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    const expectedToken =
      business.inboundWebhookSecret || process.env.WHATSAPP_VERIFY_TOKEN?.trim() || "";

    if (
      mode === "subscribe" &&
      expectedToken &&
      typeof verifyToken === "string" &&
      timingSafeMatch(verifyToken, expectedToken)
    ) {
      return res.status(200).type("text/plain").send(String(challenge || ""));
    }

    return res.status(403).send("Verification failed");
  } catch (error) {
    logger.error({ err: error }, "webhook.whatsapp_verify_failed");
    captureException(error, { tags: { area: "webhook-whatsapp" } });
    return res.status(500).send("Server error");
  }
};

function extractWhatsAppStatuses(body) {
  const statuses = [];
  const entries = Array.isArray(body?.entry) ? body.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const list = Array.isArray(change?.value?.statuses)
        ? change.value.statuses
        : [];
      for (const item of list) {
        if (item?.id && item?.status) {
          const errorDetail = item.errors?.[0]?.title || item.errors?.[0]?.message || "";
          statuses.push({
            externalId: String(item.id),
            status: String(item.status).toLowerCase(),
            error: String(errorDetail).slice(0, 500),
          });
        }
      }
    }
  }

  return statuses;
}

const RESEND_EVENT_STATUS_MAP = {
  "email.sent": "sent",
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.delivery_delayed": "queued",
  "email.complained": "failed",
  "email.failed": "failed",
};

exports.receiveEmailDeliveryWebhook = async (req, res) => {
  const expectedSecret =
    process.env.RESEND_WEBHOOK_SECRET?.trim() ||
    process.env.INBOUND_WEBHOOK_SECRET?.trim() ||
    "";
  const providedSecret =
    req.headers["x-webhook-secret"] ||
    (typeof req.headers.authorization === "string" &&
    req.headers.authorization.startsWith("Bearer ")
      ? req.headers.authorization.slice("Bearer ".length).trim()
      : "");

  if (!expectedSecret || !timingSafeMatch(String(providedSecret), expectedSecret)) {
    return res.status(401).json({ message: "Invalid delivery webhook secret" });
  }

  const eventType = String(req.body?.type || "").toLowerCase();
  const mappedStatus = RESEND_EVENT_STATUS_MAP[eventType];
  const emailId = req.body?.data?.email_id || req.body?.data?.id || null;

  if (!mappedStatus || !emailId) {
    return res.status(200).json({ ignored: true });
  }

  try {
    const errorMessage =
      mappedStatus === "bounced" || mappedStatus === "failed"
        ? String(req.body?.data?.bounce?.message || req.body?.data?.reason || eventType).slice(0, 500)
        : "";

    const updated = await Complaint.findOneAndUpdate(
      { replyDeliveryId: String(emailId) },
      {
        $set: {
          replyDeliveryStatus: mappedStatus,
          replyDeliveryUpdatedAt: new Date(),
          ...(errorMessage ? { replyDeliveryError: errorMessage } : {}),
        },
      },
      { new: true }
    ).lean();

    return res.status(200).json({
      accepted: true,
      matched: Boolean(updated),
      status: mappedStatus,
    });
  } catch (error) {
    logger.error({ err: error }, "webhook.email_delivery_failed");
    captureException(error, { tags: { area: "webhook-delivery" } });
    return res.status(500).json({ message: "Failed to process delivery event" });
  }
};

exports.receiveWhatsAppWebhook = async (req, res) => {
  let slug;
  try {
    slug = SlugSchema.parse(req.params.slug);
  } catch {
    return res.status(404).json({ message: "Webhook target not found" });
  }

  try {
    const business = await Business.findOne({ slug })
      .select("_id owner name refundPolicy slug +inboundWebhookSecret")
      .lean();

    if (!business) {
      return res.status(404).json({ message: "Webhook target not found" });
    }

    const signingSecret =
      process.env.WHATSAPP_APP_SECRET?.trim() || business.inboundWebhookSecret || "";
    const signature = req.headers["x-hub-signature-256"];
    if (!signingSecret || !verifyMetaSignature(req.rawBody, signature, signingSecret)) {
      return res.status(401).json({ message: "Invalid WhatsApp webhook signature" });
    }

    const messages = extractWhatsAppMessages(req.body);
    const statuses = extractWhatsAppStatuses(req.body);
    let created = 0;
    let duplicates = 0;
    let statusUpdates = 0;

    for (const msg of messages) {
      if (!msg.message) continue;
      const result = await processInboundComplaint(
        {
          message: msg.message,
          source: "whatsapp",
          customerContact: msg.customerContact,
          intakeChannel: "webhook_whatsapp",
          externalMessageId: msg.externalMessageId,
        },
        business
      );
      if (result.duplicate) duplicates += 1;
      else created += 1;
    }

    for (const item of statuses) {
      if (!["sent", "delivered", "read", "failed"].includes(item.status)) continue;
      const updated = await Complaint.findOneAndUpdate(
        { business: business._id, replyDeliveryId: item.externalId },
        {
          $set: {
            replyDeliveryStatus: item.status,
            replyDeliveryUpdatedAt: new Date(),
            ...(item.status === "failed" && item.error
              ? { replyDeliveryError: item.error }
              : {}),
          },
        },
        { new: true }
      ).lean();
      if (updated) statusUpdates += 1;
    }

    return res.status(200).json({
      accepted: true,
      received: messages.length,
      created,
      duplicates,
      statusUpdates,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode === 500) {
      logger.error({ err: error }, "webhook.whatsapp_failed");
      captureException(error, { tags: { area: "webhook-whatsapp" } });
    }
    return res.status(statusCode).json({
      message: statusCode === 500 ? "Failed to process WhatsApp webhook" : error.message,
    });
  }
};

module.exports.verifyMetaSignature = verifyMetaSignature;
module.exports.extractEmailWebhookFields = extractEmailWebhookFields;
module.exports.extractWhatsAppMessages = extractWhatsAppMessages;
module.exports.extractWhatsAppStatuses = extractWhatsAppStatuses;
