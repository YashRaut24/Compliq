const express = require("express");
const businessController = require("../controllers/businessController");
const teamController = require("../controllers/teamController");

const router = express.Router();

router.get("/", businessController.getBusinesses);
router.post("/invites/accept", teamController.acceptInvite);
router.get("/:id", businessController.getBusiness);
router.post("/", businessController.createBusiness);
router.patch("/:id", businessController.updateBusiness);
router.delete("/:id", businessController.deleteBusiness);
router.get("/:id/inbound-config", businessController.getInboundConfig);
router.post(
  "/:id/rotate-webhook-secret",
  businessController.rotateWebhookSecret
);
router.get("/:id/team", teamController.getTeam);
router.post("/:id/invites", teamController.createInvite);
router.delete("/:id/invites/:inviteId", teamController.revokeInvite);
router.delete("/:id/members/:memberUserId", teamController.removeMember);

module.exports = router;
