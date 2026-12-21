require("dotenv").config();
const connectDB = require("./db");

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const multer = require("multer");
const swaggerUi = require("swagger-ui-express");
const openApiSpec = require("./openapi");

const app = express();
const port = process.env.PORT || 3000;
const authRoutes = require("./routes/authRoutes");
const complaintRoutes = require("./routes/complaintRoutes");
const statsRoutes = require("./routes/statsRoutes");
const businessRoutes = require("./routes/businessRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const { publicRouter, webhookRouter } = require("./routes/inboundRoutes");
const { requireAuth } = require("./middleware/authMiddleware");
const { requestContextMiddleware } = require("./middleware/requestContext");
const { getJwtSecret } = require("./services/auth");
const { recoverPendingBulkJobs } = require("./services/bulkImportQueue");
const { logger } = require("./services/logger");
const { initSentry, captureException } = require("./services/sentry");

initSentry();

const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/^['"]|['"]$/g, "").replace(/\/+$/, ""))
  .filter(Boolean);

function compileOriginMatcher(pattern) {
  if (!pattern.includes("*")) {
    return (origin) => origin === pattern;
  }

  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[a-zA-Z0-9-]+");
  const regex = new RegExp(`^${escaped}$`);
  return (origin) => regex.test(origin);
}

const originMatchers = allowedOrigins.map(compileOriginMatcher);

function isAllowedOrigin(origin) {
  if (!origin) return true;
  const normalizedOrigin = origin.trim().replace(/\/+$/, "");
  const allowed = originMatchers.some((matches) => matches(normalizedOrigin));
  if (!allowed) {
    logger.warn(
      { origin: normalizedOrigin, allowedOrigins },
      "cors.origin_blocked"
    );
  }
  return allowed;
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many authentication attempts, please try again later." },
});

const aiComplaintLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { message: "Too many complaint submissions, please try again later." },
});

app.set("trust proxy", 1);
app.use(requestContextMiddleware);
app.use(helmet());
app.use(
  express.json({
    limit: "100kb",
    verify(req, _res, buf) {
      if (req.originalUrl && req.originalUrl.startsWith("/api/webhooks/")) {
        req.rawBody = buf;
      }
    },
  })
);
app.use(
  cors({
    origin(origin, callback) {
      return callback(null, isAllowedOrigin(origin));
    },
    credentials: true,
  })
);

function rejectDisallowedStateChangingOrigin(req, res, next) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    return next();
  }
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({ message: "Origin not allowed" });
  }
  return next();
}

app.get("/api-docs.json", (_req, res) => {
  res.status(200).json(openApiSpec);
});

app.use(
  "/api-docs",
  (_req, res, next) => {
    res.removeHeader("Content-Security-Policy");
    next();
  },
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: "Compliq API Docs",
  })
);

app.use("/api", apiLimiter, rejectDisallowedStateChangingOrigin);
app.post("/api/auth/login", authLimiter);
app.post("/api/auth/register", authLimiter);
app.post("/api/auth/forgot-password", authLimiter);
app.post("/api/auth/reset-password", authLimiter);
app.post("/api/auth/verify-email", authLimiter);
app.post("/api/auth/resend-verification", authLimiter);
app.use("/api/public", publicRouter);
app.use("/api/webhooks", webhookRouter);
app.use("/api/auth", authRoutes);

app.use("/api/complaints", requireAuth);
app.post("/api/complaints", aiComplaintLimiter);
app.post("/api/complaints/bulk", aiComplaintLimiter);

app.use("/api/complaints", complaintRoutes);
app.use("/api/stats", requireAuth, statsRoutes);
app.use("/api/businesses", requireAuth, businessRoutes);
app.use("/api/notifications", requireAuth, notificationRoutes);

app.get("/health", (_req, res) => {
  const isDbConnected = mongoose.connection.readyState === 1;
  res.status(isDbConnected ? 200 : 503).json({
    status: isDbConnected ? "ok" : "error",
    database: isDbConnected ? "connected" : "disconnected",
  });
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ message: err.message });
  }

  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ message: "Invalid JSON payload" });
  }

  logger.error({ err, requestId: _req.id }, "http.unhandled_error");
  captureException(err, { requestId: _req.id, tags: { area: "express" } });
  return res.status(500).json({
    message: "Internal server error",
    requestId: _req.id,
  });
});

async function startServer() {
  try {
    getJwtSecret();
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is not set");
    }

    await connectDB();
    const recovered = await recoverPendingBulkJobs();
    if (recovered > 0) {
      logger.info({ recovered }, "bulk_queue.recovered");
    }

    const server = await new Promise((resolve, reject) => {
      const instance = app.listen(port, "0.0.0.0", () => {
        logger.info({ host: "0.0.0.0", port }, "server.listening");
        resolve(instance);
      });
      instance.once("error", reject);
    });

    return server;
  } catch (error) {
    logger.fatal({ err: error }, "server.start_failed");
    captureException(error, { tags: { area: "startup" } });
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer, compileOriginMatcher };