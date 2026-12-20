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