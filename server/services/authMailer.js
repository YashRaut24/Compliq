function getAppBaseUrl() {
  const explicit = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;

  const firstOrigin = (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim().replace(/^['"]|['"]$/g, "").replace(/\/+$/, ""))
    .find((origin) => origin && !origin.includes("*"));

  return firstOrigin || "http://localhost:5173";
}

async function sendAuthEmail({ to, subject, text, html, kind }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();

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
      throw new Error(`Email provider rejected ${kind} email (${response.status}): ${errorText}`);
    }

    return { delivered: true, mode: "resend" };
  }

  if (process.env.NODE_ENV === "production") {
    console.warn(
      `RESEND_API_KEY/AUTH_EMAIL_FROM not configured; ${kind} email for ${to} was not sent.`
    );
    return { delivered: false, mode: "unconfigured" };
  }

  if (process.env.NODE_ENV !== "test") {
    console.info(`\n[Compliq dev email — ${kind}]\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
  }
  return { delivered: true, mode: "console" };
}

function buildVerificationEmail({ name, token }) {
  const url = `${getAppBaseUrl()}/?verifyEmail=${encodeURIComponent(token)}`;
  const safeName = name || "there";
  return {
    subject: "Verify your Compliq email address",
    text: `Hi ${safeName},\n\nVerify your email address by opening this link (valid for 24 hours):\n${url}\n\nIf you did not create a Compliq account, you can safely ignore this email.`,
    html: `<p>Hi ${escapeHtml(safeName)},</p><p>Verify your email address by clicking the link below (valid for 24 hours):</p><p><a href="${escapeHtml(url)}">Verify email address</a></p><p>If you did not create a Compliq account, you can safely ignore this email.</p>`,
  };
}

function buildPasswordResetEmail({ name, token }) {
  const url = `${getAppBaseUrl()}/?resetPassword=${encodeURIComponent(token)}`;
  const safeName = name || "there";
  return {
    subject: "Reset your Compliq password",
    text: `Hi ${safeName},\n\nReset your password by opening this link (valid for 1 hour):\n${url}\n\nIf you did not request a password reset, you can safely ignore this email.`,
    html: `<p>Hi ${escapeHtml(safeName)},</p><p>Reset your password by clicking the link below (valid for 1 hour):</p><p><a href="${escapeHtml(url)}">Reset password</a></p><p>If you did not request a password reset, you can safely ignore this email.</p>`,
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

async function sendVerificationEmail({ to, name, token }) {
  const content = buildVerificationEmail({ name, token });
  return sendAuthEmail({ to, ...content, kind: "email-verification" });
}

async function sendPasswordResetEmail({ to, name, token }) {
  const content = buildPasswordResetEmail({ name, token });
  return sendAuthEmail({ to, ...content, kind: "password-reset" });
}

module.exports = {
  getAppBaseUrl,
  sendVerificationEmail,
  sendPasswordResetEmail,
};
