const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const BCRYPT_ROUNDS = 10;
const DEFAULT_TOKEN_TTL = "7d";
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

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

function signAuthToken(user) {
  const userId = String(user._id || user.id);
  return jwt.sign(
    {
      sub: userId,
      role: user.role || "owner",
    },
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || DEFAULT_TOKEN_TTL,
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
  };
}

module.exports = {
  getJwtSecret,
  hashPassword,
  verifyPassword,
  signAuthToken,
  verifyAuthToken,
  serializeUser,
};
