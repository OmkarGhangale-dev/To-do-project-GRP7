const subtaskModel = require("../models/subtaskModel");
const taskModel = require("../models/taskModel");
const { Timestamp } = require("../config/db");

const MAX_SUBTASK_LENGTH = 200;

const normalizeTitle = (str) => str.trim().replace(/\s+/g, " ");

const computeStats = (subtasks) => {
    const total = subtasks.length;
    const completedCount = subtasks.filter((s) => Boolean(s.completed)).length;
    const progress = total > 0 ? Math.round((completedCount / total) * 100) : 0;
    return { count: total, completedCount, progress };
};

/**
 * Automatically synchronize parent task completion status based on subtask progress:
 * - All subtasks completed -> parent status becomes "Completed"
 * - Some subtasks completed (or parent was Completed and a new incomplete subtask was added/unchecked) -> "In Progress"
 * - 0 subtasks completed and parent was previously "Completed" -> "Pending"
 */
const syncParentTaskStatus = async (taskId, userId, parentTask, allSubtasks) => {
    if (!parentTask || allSubtasks.length === 0) {
        return parentTask?.status || "Pending";
    }

    const total = allSubtasks.length;
    const completedCount = allSubtasks.filter((s) => Boolean(s.completed)).length;
    let targetStatus = parentTask.status;

    if (completedCount === total) {
        targetStatus = "Completed";
    } else if (completedCount > 0) {
        if (
            parentTask.status === "Completed" ||
            parentTask.status === "Pending" ||
            parentTask.status === "To Do"
        ) {
            targetStatus = "In Progress";
        }
    } else if (parentTask.status === "Completed") {
        targetStatus = "Pending";
    }

    if (targetStatus !== parentTask.status) {
        await taskModel.updateTask(taskId, userId, {
            status: targetStatus,
            updatedAt: Timestamp.now()
        });
    }

    return targetStatus;
};

// GET /api/tasks/:taskId/subtasks
const getSubtasks = async (req, res, next) => {
    try {
        const { taskId } = req.params;
        const parentTask = await taskModel.getTaskById(taskId, req.user.uid);
        if (!parentTask) {
            return res.status(404).json({
                success: false,
                message: "Task not found or access denied."
            });
        }

        const subtasks = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
        const stats = computeStats(subtasks);

        return res.status(200).json({
            success: true,
            ...stats,
            data: subtasks
        });
    } catch (error) {
        next(error);
    }
};

// POST /api/tasks/:taskId/subtasks (supports single { title } or bulk { subtasks: [...] })
const createSubtasks = async (req, res, next) => {
    try {
        const { taskId } = req.params;
        const parentTask = await taskModel.getTaskById(taskId, req.user.uid);
        if (!parentTask) {
            return res.status(404).json({
                success: false,
                message: "Task not found or access denied."
            });
        }

        const { title, subtasks: rawList, aiProvider, aiModel } = req.body;
        const isBulk = Array.isArray(rawList);

        let candidates = [];
        if (isBulk) {
            if (rawList.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Please select at least one subtask to save."
                });
            }
            if (rawList.length > 30) {
                return res.status(400).json({
                    success: false,
                    message: "Cannot add more than 30 subtasks in a single request."
                });
            }
            candidates = rawList.map((item) => {
                if (typeof item === "string") {
                    return { title: item, aiProvider, aiModel };
                }
                if (item && typeof item === "object") {
                    return {
                        title: item.title,
                        aiProvider: item.aiProvider || aiProvider,
                        aiModel: item.aiModel || aiModel
                    };
                }
                return { title: "" };
            });
        } else {
            candidates = [{ title, aiProvider, aiModel }];
        }

        const validItems = [];
        for (const item of candidates) {
            if (typeof item.title !== "string" || !normalizeTitle(item.title)) {
                if (!isBulk) {
                    return res.status(400).json({
                        success: false,
                        message: "Subtask title cannot be empty."
                    });
                }
                continue;
            }
            const clean = normalizeTitle(item.title);
            if (clean.length > MAX_SUBTASK_LENGTH) {
                return res.status(400).json({
                    success: false,
                    message: `Subtask title cannot exceed ${MAX_SUBTASK_LENGTH} characters.`
                });
            }
            validItems.push({
                title: clean,
                aiProvider: typeof item.aiProvider === "string" ? item.aiProvider.slice(0, 50) : "manual",
                aiModel: typeof item.aiModel === "string" ? item.aiModel.slice(0, 100) : null
            });
        }

        if (validItems.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No valid non-empty subtask titles provided."
            });
        }

        const existingSubtasks = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
        const existingKeys = new Set(
            existingSubtasks.map((s) => normalizeTitle(s.title).toLowerCase())
        );

        const toInsert = [];
        let skippedDuplicates = 0;
        let nextOrder = existingSubtasks.length > 0
            ? Math.max(...existingSubtasks.map((s) => (typeof s.order === "number" ? s.order : 0))) + 1
            : 1;

        for (const item of validItems) {
            const key = item.title.toLowerCase();
            if (existingKeys.has(key)) {
                skippedDuplicates += 1;
                continue;
            }
            existingKeys.add(key);
            const now = Timestamp.now();
            toInsert.push({
                taskId,
                userId: req.user.uid,
                title: item.title,
                completed: false,
                order: nextOrder++,
                aiProvider: item.aiProvider || "manual",
                aiModel: item.aiModel || null,
                createdAt: now,
                updatedAt: now
            });
        }

        if (toInsert.length === 0) {
            return res.status(409).json({
                success: false,
                message: isBulk
                    ? "All selected subtasks already exist under this task."
                    : "A subtask with this title already exists under this task."
            });
        }

        const created = await subtaskModel.createSubtasksBulk(toInsert);
        const allSubtasks = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
        const stats = computeStats(allSubtasks);
        const parentStatus = await syncParentTaskStatus(taskId, req.user.uid, parentTask, allSubtasks);

        return res.status(201).json({
            success: true,
            message: `${created.length} subtask${created.length === 1 ? "" : "s"} saved successfully.`,
            skippedDuplicates,
            ...stats,
            parentStatus,
            data: isBulk ? created : created[0],
            allSubtasks
        });
    } catch (error) {
        next(error);
    }
};

// PUT /api/tasks/:taskId/subtasks/:subtaskId
const updateSubtask = async (req, res, next) => {
    try {
        const { taskId, subtaskId } = req.params;
        const { title, completed, order } = req.body;

        const parentTask = await taskModel.getTaskById(taskId, req.user.uid);
        if (!parentTask) {
            return res.status(404).json({
                success: false,
                message: "Task not found or access denied."
            });
        }

        const existing = await subtaskModel.getSubtaskById(subtaskId, req.user.uid);
        if (!existing || existing.taskId !== taskId) {
            return res.status(404).json({
                success: false,
                message: "Subtask not found."
            });
        }

        const updateData = {};

        if (title !== undefined) {
            if (typeof title !== "string" || !normalizeTitle(title)) {
                return res.status(400).json({
                    success: false,
                    message: "Subtask title must be a non-empty string."
                });
            }
            const cleanTitle = normalizeTitle(title);
            if (cleanTitle.length > MAX_SUBTASK_LENGTH) {
                return res.status(400).json({
                    success: false,
                    message: `Subtask title cannot exceed ${MAX_SUBTASK_LENGTH} characters.`
                });
            }

            const siblings = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
            const duplicate = siblings.find(
                (s) => s.id !== subtaskId && normalizeTitle(s.title).toLowerCase() === cleanTitle.toLowerCase()
            );
            if (duplicate) {
                return res.status(409).json({
                    success: false,
                    message: "Another subtask with this title already exists for this task."
                });
            }
            updateData.title = cleanTitle;
        }

        if (completed !== undefined) {
            if (typeof completed !== "boolean") {
                return res.status(400).json({
                    success: false,
                    message: "Completed must be a boolean."
                });
            }
            updateData.completed = completed;
        }

        if (order !== undefined) {
            if (typeof order !== "number" || !Number.isFinite(order)) {
                return res.status(400).json({
                    success: false,
                    message: "Order must be a valid number."
                });
            }
            updateData.order = order;
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No valid fields provided for update."
            });
        }

        updateData.updatedAt = Timestamp.now();
        const updated = await subtaskModel.updateSubtask(subtaskId, req.user.uid, updateData);
        const allSubtasks = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
        const stats = computeStats(allSubtasks);
        const parentStatus = await syncParentTaskStatus(taskId, req.user.uid, parentTask, allSubtasks);

        return res.status(200).json({
            success: true,
            message: "Subtask updated successfully.",
            ...stats,
            parentStatus,
            data: updated,
            allSubtasks
        });
    } catch (error) {
        next(error);
    }
};

// DELETE /api/tasks/:taskId/subtasks/:subtaskId
const deleteSubtask = async (req, res, next) => {
    try {
        const { taskId, subtaskId } = req.params;
        const parentTask = await taskModel.getTaskById(taskId, req.user.uid);
        if (!parentTask) {
            return res.status(404).json({
                success: false,
                message: "Task not found or access denied."
            });
        }

        const existing = await subtaskModel.getSubtaskById(subtaskId, req.user.uid);
        if (!existing || existing.taskId !== taskId) {
            return res.status(404).json({
                success: false,
                message: "Subtask not found."
            });
        }

        await subtaskModel.deleteSubtask(subtaskId, req.user.uid);
        const allSubtasks = await subtaskModel.getSubtasksByTask(taskId, req.user.uid);
        const stats = computeStats(allSubtasks);
        const parentStatus = await syncParentTaskStatus(taskId, req.user.uid, parentTask, allSubtasks);

        return res.status(200).json({
            success: true,
            message: "Subtask deleted successfully.",
            ...stats,
            parentStatus,
            allSubtasks
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    getSubtasks,
    createSubtasks,
    updateSubtask,
    deleteSubtask
};
