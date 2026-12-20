const express = require("express");
const complaintController = require("../controllers/complaintController");
const multer = require("multer");

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

router.get("/", complaintController.getComplaints);
router.post("/", complaintController.createComplaint);
router.post("/bulk", upload.single("file"), complaintController.uploadComplaints);
router.get("/bulk/jobs", complaintController.getBulkImportJobs);
router.get("/bulk/jobs/:jobId", complaintController.getBulkImportJob);
router.post(
  "/bulk/jobs/:jobId/cancel",
  complaintController.cancelBulkImportJob
);
router.patch("/:id", complaintController.updateComplaint);
router.delete("/:id", complaintController.deleteComplaint);
router.patch("/:id/reply", complaintController.updateComplaintReply);
router.post("/:id/reply/approve", complaintController.approveComplaintReply);
router.post("/:id/reply/send", complaintController.sendComplaintReply);

module.exports = router;
