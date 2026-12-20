const express = require("express");
const rateLimit = require("express-rate-limit");
const inboundController = require("../controllers/inboundController");

const publicRouter = express.Router();
const publicSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many submissions from this IP. Please try again later." },
});

publicRouter.get("/businesses/:slug", inboundController.getPublicBusiness);
publicRouter.post(
  "/businesses/:slug/complaints",
  publicSubmitLimiter,
  inboundController.submitPublicComplaint
);

const webhookRouter = express.Router();
const webhookLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many webhook requests" },
});

webhookRouter.post(
  "/email/:slug",
  webhookLimiter,
  inboundController.receiveEmailWebhook
);
webhookRouter.post(
  "/delivery/email",
  webhookLimiter,
  inboundController.receiveEmailDeliveryWebhook
);
webhookRouter.get(
  "/whatsapp/:slug",
  inboundController.verifyWhatsAppWebhook
);
webhookRouter.post(
  "/whatsapp/:slug",
  webhookLimiter,
  inboundController.receiveWhatsAppWebhook
);

module.exports = { publicRouter, webhookRouter };
