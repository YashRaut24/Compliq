const mongoose = require("mongoose");
const ComplaintActivity = require("../models/ComplaintActivity");
const { logger } = require("./logger");

function recordComplaintActivity({
  complaintId,
  businessId,
  actor,
  action,
  details = {},
}) {
  if (!complaintId || !businessId || !action) return;
  if (mongoose.connection.readyState !== 1) return;

  Promise.resolve()
    .then(() =>
      ComplaintActivity.create({
        complaint: complaintId,
        business: businessId,
        actor: actor?.id && mongoose.isValidObjectId(actor.id) ? actor.id : null,
        actorName: actor?.name || actor?.email || "System",
        action,
        details,
      })
    )
    .catch((error) => {
      logger.warn({ err: error, action }, "audit.record_failed");
    });
}

module.exports = { recordComplaintActivity };
