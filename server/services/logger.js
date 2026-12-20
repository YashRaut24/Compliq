const { AsyncLocalStorage } = require("node:async_hooks");
const pino = require("pino");

const requestContextStorage = new AsyncLocalStorage();

function resolveLogLevel() {
  const configured = process.env.LOG_LEVEL?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "test") return "silent";
  return "info";
}

const logger = pino({
  level: resolveLogLevel(),
  base: {
    service: "compliq-api",
    env: process.env.NODE_ENV || "development",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "password",
      "passwordHash",
      "token",
      "refreshToken",
      "accessToken",
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.tokenHash",
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "headers.authorization",
      "headers.cookie",
    ],
    censor: "[REDACTED]",
  },
  mixin() {
    const ctx = requestContextStorage.getStore();
    if (!ctx) return {};
    const fields = {};
    if (ctx.requestId) fields.requestId = ctx.requestId;
    if (ctx.userId) fields.userId = ctx.userId;
    return fields;
  },
});

function runWithRequestContext(initialContext, fn) {
  const parent = requestContextStorage.getStore() || {};
  return requestContextStorage.run({ ...parent, ...initialContext }, fn);
}

function updateRequestContext(fields) {
  const store = requestContextStorage.getStore();
  if (store && fields && typeof fields === "object") {
    Object.assign(store, fields);
  }
}

function getRequestContext() {
  return requestContextStorage.getStore() || {};
}

module.exports = {
  logger,
  runWithRequestContext,
  updateRequestContext,
  getRequestContext,
};
