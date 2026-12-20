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
  },
  { timestamps: true }
);

module.exports = mongoose.model("Business", businessSchema);