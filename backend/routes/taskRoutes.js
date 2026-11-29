const express = require("express");
const router = express.Router();

const taskController = require("../controllers/taskController");
const subtaskController = require("../controllers/subtaskController");
const { authenticateUser } = require("../middlewares/authMiddleware");

router.use(authenticateUser);

router.post("/", taskController.createTask);
router.get("/", taskController.getTasks);
router.get("/:id", taskController.getTask);
router.put("/:id", taskController.updateTask);
router.delete("/:id", taskController.deleteTask);

// Subtask management under a specific parent task
router.get("/:taskId/subtasks", subtaskController.getSubtasks);
router.post("/:taskId/subtasks", subtaskController.createSubtasks);
router.put("/:taskId/subtasks/:subtaskId", subtaskController.updateSubtask);
router.delete("/:taskId/subtasks/:subtaskId", subtaskController.deleteSubtask);

module.exports = router;