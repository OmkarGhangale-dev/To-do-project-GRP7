const express = require("express");
const router = express.Router();

const aiController = require("../controllers/aiController");
const { authenticateUser } = require("../middlewares/authMiddleware");

router.use(authenticateUser);

router.post("/breakdown-task", aiController.breakdownTask);

module.exports = router;
