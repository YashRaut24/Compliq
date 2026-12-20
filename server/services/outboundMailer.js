const DEFAULT_GRAPH_API_VERSION = "v21.0";

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function normalizePhoneDigits(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? digits : "";
}

function getEmailFromAddress() {
  return (
    process.env.OUTBOUND_EMAIL_FROM?.trim() ||
    process.env.AUTH_EMAIL_FROM?.trim() ||
    ""
  );
}

function getDeliveryCapabilities() {
  return {
    email: Boolean(process.env.RESEND_API_KEY?.trim() && getEmailFromAddress()),
    whatsapp: Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
        process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    ),
  };
}

function providerError(message, statusCode, retryable = false) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.retryable = retryable;
  return err;
}

async function sendEmailViaResend({ to, subject, text, replyTo }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = getEmailFromAddress();
  if (!apiKey || !from) {
    throw providerError("Outbound email provider (Resend) is not configured", 503, false);
  }

  const recipient = String(to || "").trim();
  if (!isValidEmail(recipient)) {
    throw providerError(
      "A valid customer email address is required for live email sending",
      400,
      false
    );
  }

  const body = { from, to: [recipient], subject, text };
  if (replyTo && isValidEmail(replyTo)) {
    body.reply_to = replyTo;
  }

  let response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (networkError) {
    throw providerError(
      `Email delivery network error: ${networkError.message}`,
      502,
      true
    );
  }

  const rawText = await response.text().catch(() => "");
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    const detail = data?.message || data?.error || rawText || `HTTP ${response.status}`;
    throw providerError(
      `Email provider rejected message: ${String(detail).slice(0, 300)}`,
      retryable ? 503 : 502,
      retryable
    );
  }

  return {
    provider: "resend",
    externalId: data?.id ? String(data.id) : null,
  };
}

async function sendWhatsAppViaCloudApi({ to, text }) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version =
    process.env.WHATSAPP_GRAPH_API_VERSION?.trim() || DEFAULT_GRAPH_API_VERSION;

  if (!token || !phoneNumberId) {
    throw providerError("WhatsApp Cloud API is not configured", 503, false);
  }

  const digits = normalizePhoneDigits(to);
  if (!digits) {
    throw providerError(
      "A valid customer WhatsApp phone number (with country code) is required for live sending",
      400,
      false
    );
  }

  let response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "text",
          text: { preview_url: false, body: String(text) },
        }),
      }
    );
  } catch (networkError) {
    throw providerError(
      `WhatsApp delivery network error: ${networkError.message}`,
      502,
      true
    );
  }

  const rawText = await response.text().catch(() => "");
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    const detail = data?.error?.message || rawText || `HTTP ${response.status}`;
    throw providerError(
      `WhatsApp API rejected message: ${String(detail).slice(0, 300)}`,
      retryable ? 503 : 502,
      retryable
    );
  }

  const messageId = data?.messages?.[0]?.id;
  return {
    provider: "whatsapp_cloud",
    externalId: messageId ? String(messageId) : null,
  };
}

async function dispatchOutboundReply({ complaint, business, channel }) {
  const shortId = String(complaint._id || complaint.id || "").slice(-6);
  const issueLabel = String(complaint.issueType || "other").replace(/_/g, " ");
  const subject = `Re: ${business?.name ? `${business.name} — ` : ""}Your ${issueLabel} inquiry${shortId ? ` (#${shortId})` : ""}`;

  if (channel === "email") {
    return sendEmailViaResend({
      to: complaint.customerContact,
      subject,
      text: complaint.replyDraft,
    });
  }

  if (channel === "whatsapp") {
    return sendWhatsAppViaCloudApi({
      to: complaint.customerContact,
      text: complaint.replyDraft,
    });
  }

  throw providerError(
    `Automated live sending is only supported for email and whatsapp (got "${channel}").`,
    400,
    false
  );
}

module.exports = {
  getDeliveryCapabilities,
  isValidEmail,
  normalizePhoneDigits,
  sendEmailViaResend,
  sendWhatsAppViaCloudApi,
  dispatchOutboundReply,
};
