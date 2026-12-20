const mongoose = require("mongoose");

const bulkImportRowSchema = new mongoose.Schema(
  {
    row: { type: Number, required: true },
    businessId: { type: String, required: true },
    message: { type: String, default: "" },
    source: { type: String, default: undefined },
    customerContact: { type: String, default: undefined },
  },
  { _id: false }
);

const bulkImportResultSchema = new mongoose.Schema(
  {
    row: { type: Number, required: true },
    success: { type: Boolean, required: true },
    complaintId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Complaint",
      default: null,
    },
    error: { type: String, default: null },
  },
  { _id: false }
);

const bulkImportJobSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    filename: {
      type: String,
      trim: true,
      maxlength: 255,
      default: "complaints.csv",
    },
    status: {
      type: String,
      enum: [
        "queued",
        "processing",
        "completed",
        "completed_with_errors",
        "failed",
        "cancelled",
      ],
      default: "queued",
      index: true,
    },
    total: {
      type: Number,
      required: true,
      min: 0,
    },
    processed: {
      type: Number,
      default: 0,
      min: 0,
    },
    succeeded: {
      type: Number,
      default: 0,
      min: 0,
    },
    failed: {
      type: Number,
      default: 0,
      min: 0,
    },
    rows: {
      type: [bulkImportRowSchema],
      default: [],
      select: false,
    },
    results: {
      type: [bulkImportResultSchema],
      default: [],
    },
    error: {
      type: String,
      default: "",
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

bulkImportJobSchema.index({ owner: 1, createdAt: -1 });
bulkImportJobSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60 }
);

module.exports = mongoose.model("BulkImportJob", bulkImportJobSchema);
