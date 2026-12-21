const mongoose = require("mongoose");

const businessSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    industry: {
      type: String,
      trim: true,
    },
    refundPolicy: {
      type: String,
      trim: true,
      default: "",
      maxlength: 2000,
    },
    slug: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
      maxlength: 100,
    },
    publicFormEnabled: {
      type: Boolean,
      default: true,
    },
    slaConfig: {
      firstResponseMinutes: {
        low: { type: Number, min: 1, max: 43200, default: 1440 },
        normal: { type: Number, min: 1, max: 43200, default: 480 },
        high: { type: Number, min: 1, max: 43200, default: 120 },
        urgent: { type: Number, min: 1, max: 43200, default: 30 },
      },
      resolutionMinutes: {
        low: { type: Number, min: 1, max: 43200, default: 4320 },
        normal: { type: Number, min: 1, max: 43200, default: 1440 },
        high: { type: Number, min: 1, max: 43200, default: 480 },
        urgent: { type: Number, min: 1, max: 43200, default: 120 },
      },
      alertsEnabled: {
        type: Boolean,
        default: true,
      },
      alertEmail: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 254,
        default: "",
      },
    },
    replyTemplates: {
      type: [
        {
          title: {
            type: String,
            required: true,
            trim: true,
            maxlength: 80,
          },
          issueType: {
            type: String,
            enum: ["all", "refund", "delay", "abuse", "other"],
            default: "all",
          },
          body: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2000,
          },
        },
      ],
      default: [],
    },
    inboundWebhookSecret: {
      type: String,
      select: false,
      default: null,
    },
    members: {
      type: [
        {
          _id: false,
          user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
          },
          role: {
            type: String,
            enum: ["owner", "member"],
            default: "member",
          },
          invitedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
          },
          joinedAt: {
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

businessSchema.index({ "members.user": 1 });

module.exports = mongoose.model("Business", businessSchema);