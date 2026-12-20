const crypto = require("node:crypto");
const { logger, runWithRequestContext, updateRequestContext } = require("../services/logger");

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

function resolveRequestId(headerValue) {
  if (typeof headerValue === "string") {
    const trimmed = headerValue.trim();
    if (SAFE_REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

function requestContextMiddleware(req, res, next) {
  const requestId = resolveRequestId(req.headers["x-request-id"]);
  const startTime = process.hrtime.bigint();

  req.id = requestId;
  req.log = logger;
  res.setHeader("X-Request-Id", requestId);

  return runWithRequestContext({ requestId }, () => {
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startTime) / 1e6;
      const path = req.originalUrl?.split("?")[0] || req.url;
      const statusCode = res.statusCode;

      if (req.user?.id) {
        updateRequestContext({ userId: req.user.id });
      }

      const logPayload = {
        method: req.method,
        path,
        statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      };

      if (path === "/health" && statusCode === 200) {
        req.log.debug(logPayload, "http.request");
      } else if (statusCode >= 500) {
        req.log.error(logPayload, "http.request");
      } else if (statusCode >= 400) {
        req.log.warn(logPayload, "http.request");
      } else {
        req.log.info(logPayload, "http.request");
      }
    });

    return next();
  });
}

module.exports = { requestContextMiddleware, resolveRequestId };
