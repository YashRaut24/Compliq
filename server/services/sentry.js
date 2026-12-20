const Sentry = require("@sentry/node");
const { logger, getRequestContext } = require("./logger");

let sentryEnabled = false;

function initSentry() {
  if (sentryEnabled) return true;

  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    return false;
  }

  const parsedRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE);
  const tracesSampleRate =
    Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 1
      ? parsedRate
      : 0.1;

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || "development",
    tracesSampleRate,
    sendDefaultPii: false,
  });

  sentryEnabled = true;
  logger.info({ tracesSampleRate }, "sentry.initialized");
  return true;
}

function isSentryEnabled() {
  return sentryEnabled;
}

function captureException(error, context = {}) {
  if (!sentryEnabled) return;

  const requestContext = getRequestContext();
  Sentry.withScope((scope) => {
    const requestId = context.requestId || requestContext.requestId;
    if (requestId) {
      scope.setTag("requestId", String(requestId));
    }
    const userId = context.userId || requestContext.userId;
    if (userId) {
      scope.setUser({ id: String(userId) });
    }
    if (context.tags && typeof context.tags === "object") {
      for (const [key, value] of Object.entries(context.tags)) {
        scope.setTag(key, String(value));
      }
    }
    if (context.extra && typeof context.extra === "object") {
      scope.setExtras(context.extra);
    }
    Sentry.captureException(error);
  });
}

module.exports = {
  initSentry,
  isSentryEnabled,
  captureException,
};
