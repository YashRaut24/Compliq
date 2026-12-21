const express = require("express");
const complaintController = require("../controllers/complaintController");
const multer = require("multer");
const { attachmentUpload } = require("../services/attachmentStorage");

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

function handleAttachmentUpload(req, res, next) {
  attachmentUpload.single("file")(req, res, (err) => {
    if (err) {
      return res
        .status(err.statusCode || 400)
        .json({ message: err.message || "Invalid attachment upload" });
    }
    return next();
  });
}

router.get("/", complaintController.getComplaints);
router.get("/export", complaintController.exportComplaintsCsv);
router.get(
  "/delivery-capabilities",
  complaintController.getDeliveryCapabilities
);
router.post("/", complaintController.createComplaint);
router.post("/bulk-action", complaintController.bulkActionComplaints);
router.post("/bulk", upload.single("file"), complaintController.uploadComplaints);
router.get("/bulk/jobs", complaintController.getBulkImportJobs);
router.get("/bulk/jobs/:jobId", complaintController.getBulkImportJob);
router.post(
  "/bulk/jobs/:jobId/cancel",
  complaintController.cancelBulkImportJob
);
router.patch("/:id", complaintController.updateComplaint);
router.delete("/:id", complaintController.deleteComplaint);
router.post("/:id/restore", complaintController.restoreComplaint);
router.patch("/:id/reply", complaintController.updateComplaintReply);
router.post("/:id/reply/regenerate", complaintController.regenerateComplaintReply);
router.post("/:id/reply/approve", complaintController.approveComplaintReply);
router.post("/:id/reply/send", complaintController.sendComplaintReply);
router.post("/:id/reply/retry", complaintController.retryComplaintDelivery);
router.post("/:id/assign", complaintController.assignComplaint);
router.post("/:id/notes", complaintController.addInternalNote);
router.get("/:id/activity", complaintController.getComplaintActivity);
router.post("/:id/thread", complaintController.addThreadMessage);
router.post(
  "/:id/attachments",
  handleAttachmentUpload,
  complaintController.uploadAttachment
);
router.get(
  "/:id/attachments/:attachmentId",
  complaintController.downloadAttachment
);
router.delete(
  "/:id/attachments/:attachmentId",
  complaintController.deleteAttachment
);

module.exports = router;
