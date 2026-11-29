const { breakdownTaskWithBothProviders, sanitizeText } = require("../services/aiService");

// POST /api/ai/breakdown-task
const breakdownTask = async (req, res, next) => {
    try {
        const { title, description } = req.body || {};

        if (typeof title !== "string" || !sanitizeText(title, 200)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid task title before generating subtasks."
            });
        }

        const cleanTitle = sanitizeText(title, 200);
        if (cleanTitle.length < 3) {
            return res.status(400).json({
                success: false,
                message: "Task title must be at least 3 characters long."
            });
        }

        if (description !== undefined && description !== null && typeof description !== "string") {
            return res.status(400).json({
                success: false,
                message: "Task description must be a valid text string."
            });
        }

        const cleanDescription = description ? sanitizeText(description, 2000) : "";

        const result = await breakdownTaskWithBothProviders(cleanTitle, cleanDescription);

        return res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    breakdownTask
};
