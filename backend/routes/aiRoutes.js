const express = require("express");
const router = express.Router();

const {
    prioritizeTasks,
    getNextTask,
    comparePrioritize,
    compareNextTask,
    compareBreakdown,
    compareTaskSense,
    compareImproveDescription,
    compareActionIQ,
} = require("../controllers/aiController");
const { authenticateUser } = require("../middlewares/authMiddleware");

// All AI routes require authentication — user-specific task data only
router.use(authenticateUser);

/**
 * POST /api/ai/prioritize
 * Analyses an array of tasks and returns recommended priorities and ordering.
 */
router.post("/prioritize", prioritizeTasks);

/**
 * POST /api/ai/next-task
 * Returns the single best task to focus on right now.
 */
router.post("/next-task", getNextTask);

/**
 * POST /api/ai/compare-prioritize
 * Runs identical priority analysis prompts against Google Gemini and Groq side-by-side.
 */
router.post("/compare-prioritize", comparePrioritize);

/**
 * POST /api/ai/compare-next-task
 * Runs identical next-task recommendation prompts against Google Gemini and Groq side-by-side.
 */
router.post("/compare-next-task", compareNextTask);

/**
 * POST /api/ai/compare-breakdown
 * Breaks a complex task into sequential subtasks using Google Gemini and Groq side-by-side.
 */
router.post("/compare-breakdown", compareBreakdown);

/**
 * POST /api/ai/tasksense/compare
 * Analyses task effort, complexity, risks, and workload using Google Gemini and Groq side-by-side.
 */
router.post("/tasksense/compare", compareTaskSense);

/**
 * POST /api/ai/compare-improve-description
 * Rewrites unclear task descriptions using Google Gemini and Groq side-by-side.
 */
router.post("/compare-improve-description", compareImproveDescription);

/**
 * POST /api/ai/compare-actioniq
 * Extracts/recommends practical action items from notes or pending tasks via Gemini and Groq.
 */
router.post("/compare-actioniq", compareActionIQ);

module.exports = router;
