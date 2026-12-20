const mongoose = require("mongoose");

const workspaceInviteSchema = new mongoose.Schema(
  {
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    role: {
      type: String,
      enum: ["owner", "member"],
      default: "member",
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

workspaceInviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
workspaceInviteSchema.index({ business: 1, email: 1, acceptedAt: 1 });

module.exports = mongoose.model("WorkspaceInvite", workspaceInviteSchema);
