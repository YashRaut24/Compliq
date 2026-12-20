const mongoose = require("mongoose");

const complaintSchema = new mongoose.Schema(
  {
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    source: {
      type: String,
      enum: ["whatsapp", "email", "other"],
      default: "other",
    },
    customerContact: {
      type: String,
      trim: true,
      maxlength: 254,
      default: "",
    },
    intakeChannel: {
      type: String,
      enum: ["manual", "csv", "public_form", "webhook_email", "webhook_whatsapp"],
      default: "manual",
    },
    externalMessageId: {
      type: String,
      trim: true,
      maxlength: 255,
      default: null,
    },
    issueType: {
      type: String,
      enum: ["refund", "delay", "abuse", "other"],
      default: "other",
    },
    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      default: "normal",
    },
    sentiment: {
      type: String,
      enum: ["positive", "neutral", "negative"],
      default: "neutral",
    },
    replyDraft: {
      type: String,
      trim: true,
    },
    replyStatus: {
      type: String,
      enum: ["draft", "approved", "sent"],
      default: "draft",
    },
    replyApprovedAt: {
      type: Date,
      default: null,
    },
    replySentAt: {
      type: Date,
      default: null,
    },
    replySentChannel: {
      type: String,
      enum: ["email", "whatsapp", "other"],
      default: null,
    },
    status: {
      type: String,
      enum: ["new", "in_review", "resolved"],
      default: "new",
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    internalNotes: {
      type: [
        {
          author: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
          },
          authorName: {
            type: String,
            trim: true,
            maxlength: 120,
            default: "Team member",
          },
          text: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2000,
          },
          createdAt: {
            type: Date,
            default: Date.now,
          },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

complaintSchema.index({ createdAt: -1 });
complaintSchema.index({ business: 1, createdAt: -1 });
complaintSchema.index({ business: 1, issueType: 1, priority: 1, status: 1 });
complaintSchema.index(
  { business: 1, externalMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalMessageId: { $type: "string" } },
  }
);

module.exports = mongoose.model("Complaint", complaintSchema);