const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const BCRYPT_ROUNDS = 10;
const DEFAULT_ACCESS_TOKEN_TTL = "15m";
const DEFAULT_ACCESS_COOKIE_MAX_AGE_SEC = 15 * 60;
const DEFAULT_REFRESH_TTL_DAYS = 30;
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

const ACCESS_COOKIE_NAME = "compliq_access";
const REFRESH_COOKIE_NAME = "compliq_refresh";

let ephemeralDevSecret = null;

function getJwtSecret() {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured) {
    return configured;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is required in production");
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString("hex");
    console.warn(
      "JWT_SECRET is not set; using an ephemeral secret for this process."
    );
  }

  return ephemeralDevSecret;
}

function getRefreshTokenTtlMs() {
  const raw = Number(process.env.REFRESH_TOKEN_TTL_DAYS);
  const days = Number.isFinite(raw) && raw >= 1 && raw <= 365
    ? raw
    : DEFAULT_REFRESH_TTL_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

function parseDurationToSeconds(value, fallbackSec) {
  if (typeof value !== "string") return fallbackSec;
  const match = value.trim().match(/^(\d+)\s*([smhd])$/i);
  if (!match) return fallbackSec;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[unit];
  return amount > 0 && multiplier ? amount * multiplier : fallbackSec;
}

function getAccessCookieMaxAgeSec() {
  return parseDurationToSeconds(
    process.env.JWT_EXPIRES_IN || DEFAULT_ACCESS_TOKEN_TTL,
    DEFAULT_ACCESS_COOKIE_MAX_AGE_SEC
  );
}

function getCookieSecurityOptions() {
  const envSecure = process.env.AUTH_COOKIE_SECURE?.trim().toLowerCase();
  const secure = envSecure === "true"
    ? true
    : envSecure === "false"
      ? false
      : process.env.NODE_ENV === "production";

  const rawSameSite = process.env.AUTH_COOKIE_SAMESITE?.trim().toLowerCase();
  let sameSite = "Lax";
  if (rawSameSite === "strict") sameSite = "Strict";
  else if (rawSameSite === "none") sameSite = "None";
  else if (rawSameSite === "lax") sameSite = "Lax";

  // Browsers reject SameSite=None without Secure.
  if (sameSite === "None" && !secure) {
    sameSite = "Lax";
  }

  return { secure, sameSite };
}

function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || "/"}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) parts.push("Secure");
  if (typeof options.maxAge === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  if (options.expires instanceof Date) {
    parts.push(`Expires=${options.expires.toUTCString()}`);
  }
  return parts.join("; ");
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== "string" || !cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }

  return cookies;
}

function setAuthCookies(res, { accessToken, refreshToken }) {
  const { secure, sameSite } = getCookieSecurityOptions();
  const cookies = [];

  if (accessToken) {
    cookies.push(
      serializeCookie(ACCESS_COOKIE_NAME, accessToken, {
        path: "/",
        httpOnly: true,
        secure,
        sameSite,
        maxAge: getAccessCookieMaxAgeSec(),
      })
    );
  }

  if (refreshToken) {
    cookies.push(
      serializeCookie(REFRESH_COOKIE_NAME, refreshToken, {
        path: "/api/auth",
        httpOnly: true,
        secure,
        sameSite,
        maxAge: Math.floor(getRefreshTokenTtlMs() / 1000),
      })
    );
  }

  if (cookies.length > 0) {
    res.setHeader("Set-Cookie", cookies);
  }
}

function clearAuthCookies(res) {
  const { secure, sameSite } = getCookieSecurityOptions();
  const expired = new Date(0);
  res.setHeader("Set-Cookie", [
    serializeCookie(ACCESS_COOKIE_NAME, "", {
      path: "/",
      httpOnly: true,
      secure,
      sameSite,
      maxAge: 0,
      expires: expired,
    }),
    serializeCookie(REFRESH_COOKIE_NAME, "", {
      path: "/api/auth",
      httpOnly: true,
      secure,
      sameSite,
      maxAge: 0,
      expires: expired,
    }),
  ]);
}

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

function generateOpaqueToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

function signAuthToken(user) {
  const userId = String(user._id || user.id);
  return jwt.sign(
    {
      sub: userId,
      role: user.role || "owner",
      tv: Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0,
      type: "access",
    },
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || DEFAULT_ACCESS_TOKEN_TTL,
    }
  );
}

function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret());
}

function serializeUser(user) {
  return {
    id: String(user._id || user.id),
    name: user.name,
    email: user.email,
    role: user.role || "owner",
    emailVerified: Boolean(user.emailVerified),
  };
}

module.exports = {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  getJwtSecret,
  getRefreshTokenTtlMs,
  parseCookies,
  serializeCookie,
  setAuthCookies,
  clearAuthCookies,
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  signAuthToken,
  verifyAuthToken,
  serializeUser,
};
