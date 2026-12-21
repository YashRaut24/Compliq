const mongoose = require("mongoose");

const complaintActivitySchema = new mongoose.Schema(
  {
    complaint: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Complaint",
      required: true,
      index: true,
    },
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "System",
    },
    action: {
      type: String,
      enum: [
        "complaint_created",
        "triage_updated",
        "assigned",
        "reply_edited",
        "reply_regenerated",
        "reply_approved",
        "reply_sent",
        "reply_retried",
        "note_added",
        "thread_message_added",
        "complaint_reopened",
        "attachment_uploaded",
        "complaint_deleted",
        "complaint_restored",
      ],
      required: true,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

complaintActivitySchema.index({ complaint: 1, createdAt: -1 });

module.exports = mongoose.model("ComplaintActivity", complaintActivitySchema);
