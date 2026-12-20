const mongoose = require("mongoose");
const User = require("../models/User");
const {
  ACCESS_COOKIE_NAME,
  parseCookies,
  verifyAuthToken,
  serializeUser,
} = require("../services/auth");
const { logger, updateRequestContext } = require("../services/logger");
const { captureException } = require("../services/sentry");

function extractAccessToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[ACCESS_COOKIE_NAME]) {
    return cookies[ACCESS_COOKIE_NAME];
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice("Bearer ".length).trim();
    if (bearer) return bearer;
  }

  return "";
}

async function requireAuth(req, res, next) {
  const token = extractAccessToken(req);
  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  let payload;
  try {
    payload = verifyAuthToken(token);
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  if (payload?.type && payload.type !== "access") {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  const userId = payload?.sub;
  if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  try {
    const user = await User.findById(userId)
      .select("_id name email role emailVerified tokenVersion")
      .lean();

    if (!user) {
      return res.status(401).json({ message: "Invalid or expired token" });
    }

    const tokenVersion = Number.isInteger(payload.tv) ? payload.tv : 0;
    const currentVersion = Number.isInteger(user.tokenVersion)
      ? user.tokenVersion
      : 0;
    if (tokenVersion !== currentVersion) {
      return res.status(401).json({ message: "Session has been revoked" });
    }

    req.user = serializeUser(user);
    updateRequestContext({ userId: req.user.id });
    return next();
  } catch (error) {
    logger.error({ err: error }, "auth.verify_failed");
    captureException(error, { tags: { area: "auth-middleware" } });
    return res.status(500).json({ message: "Authentication check failed" });
  }
}

module.exports = { requireAuth, extractAccessToken };
