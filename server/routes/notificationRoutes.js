const express = require("express");
const notificationController = require("../controllers/notificationController");

const router = express.Router();

router.get("/", notificationController.getNotifications);
router.post("/read-all", notificationController.markAllNotificationsRead);
router.post("/:id/read", notificationController.markNotificationRead);

module.exports = router;
