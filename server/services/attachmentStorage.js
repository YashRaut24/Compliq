const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const multer = require("multer");

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME_TO_EXT = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
};

function getUploadsDir() {
  const configured = process.env.UPLOADS_DIR?.trim();
  const dir = configured
    ? path.resolve(configured)
    : path.resolve(__dirname, "..", "uploads");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sanitizeOriginalName(name) {
  const base = path.basename(String(name || "attachment"));
  return base.replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "attachment";
}

function resolveSafeFilePath(storedFilename) {
  if (
    typeof storedFilename !== "string" ||
    !storedFilename ||
    path.basename(storedFilename) !== storedFilename ||
    storedFilename.includes("..")
  ) {
    return null;
  }

  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, storedFilename);
  if (!resolved.startsWith(`${uploadsDir}${path.sep}`)) {
    return null;
  }
  return resolved;
}

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    try {
      cb(null, getUploadsDir());
    } catch (error) {
      cb(error);
    }
  },
  filename(_req, file, cb) {
    const ext = ALLOWED_MIME_TO_EXT[file.mimetype] || "";
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const attachmentUpload = multer({
  storage,
  limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
  fileFilter(_req, file, cb) {
    if (!Object.hasOwn(ALLOWED_MIME_TO_EXT, file.mimetype)) {
      const error = new Error(
        "Only PNG, JPEG, WebP, GIF images and PDF files are allowed."
      );
      error.statusCode = 400;
      return cb(error, false);
    }
    return cb(null, true);
  },
});

module.exports = {
  MAX_ATTACHMENT_BYTES,
  ALLOWED_MIME_TO_EXT,
  getUploadsDir,
  sanitizeOriginalName,
  resolveSafeFilePath,
  attachmentUpload,
};
