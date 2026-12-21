const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const Notification = require("../models/Notification");
const { resolveTenantBusinessIds } = require("../services/tenantScope");
const { syncOverdueNotifications } = require("../services/slaService");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const ListFiltersSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
  unreadOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const ReadAllSchema = z.strictObject({
  businessId: z
    .string()
    .trim()
    .refine((id) => mongoose.isValidObjectId(id), "Invalid businessId")
    .optional(),
});

exports.getNotifications = async (req, res) => {
  try {
    const filters = ListFiltersSchema.parse(req.query);
    const businessIds = await resolveTenantBusinessIds(
      req.user.id,
      filters.businessId
    );

    if (businessIds.length > 0) {
      await syncOverdueNotifications({
        userId: req.user.id,
        businessIds,
      });
    }

    const query = { recipient: req.user.id };
    if (filters.businessId && businessIds.length > 0) {
      query.business =
        businessIds.length === 1 ? businessIds[0] : { $in: businessIds };
    }
    if (filters.unreadOnly) {
      query.readAt = null;
    }

    const unreadQuery = { recipient: req.user.id, readAt: null };
    if (query.business) {
      unreadQuery.business = query.business;
    }

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .limit(filters.limit)
        .lean(),
      Notification.countDocuments(unreadQuery),
    ]);

    return res.status(200).json({
      notifications: notifications.map((item) => ({
        id: String(item._id),
        business: String(item.business),
        complaint: item.complaint ? String(item.complaint) : null,
        kind: item.kind,
        title: item.title,
        message: item.message,
        emailSent: Boolean(item.emailSent),
        readAt: item.readAt || null,
        createdAt: item.createdAt || null,
      })),
      unreadCount,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid notification filters",
        errors: error.issues,
      });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    logger.error({ err: error }, "notifications.list_failed");
    captureException(error, { tags: { area: "notifications" } });
    return res.status(500).json({ message: "Failed to fetch notifications" });
  }
};

exports.markNotificationRead = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid notification ID" });
  }

  try {
    const now = new Date();
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user.id },
      { $set: { readAt: now } },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(404).json({ message: "Notification not found" });
    }

    return res.status(200).json({
      notification: {
        id: String(updated._id),
        readAt: updated.readAt,
      },
    });
  } catch (error) {
    logger.error({ err: error }, "notifications.mark_read_failed");
    captureException(error, { tags: { area: "notifications" } });
    return res.status(500).json({ message: "Failed to mark notification read" });
  }
};

exports.markAllNotificationsRead = async (req, res) => {
  let body = {};
  try {
    body = ReadAllSchema.parse(req.body ?? {});
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid request body",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const query = { recipient: req.user.id, readAt: null };
    if (body.businessId) {
      const businessIds = await resolveTenantBusinessIds(
        req.user.id,
        body.businessId
      );
      if (businessIds.length > 0) {
        query.business =
          businessIds.length === 1 ? businessIds[0] : { $in: businessIds };
      }
    }

    await Notification.updateMany(query, { $set: { readAt: new Date() } });
    return res.status(200).json({ ok: true });
  } catch (error) {
    logger.error({ err: error }, "notifications.mark_all_read_failed");
    captureException(error, { tags: { area: "notifications" } });
    return res
      .status(500)
      .json({ message: "Failed to mark notifications read" });
  }
};
