const express = require("express");
const statsController = require("../controllers/statsController");

const router = express.Router();

router.get("/", statsController.getStats);
router.get("/llm", statsController.getLlmStats);

module.exports = router;