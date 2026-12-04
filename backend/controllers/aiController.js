/**
 * aiController.js
 * Smart AI Task Manager — Dual-Engine (Google Gemini & Groq) controller
 *
 * Features:
 *  POST /api/ai/prioritize         — Analyse tasks and recommend priorities / ordering (Groq)
 *  POST /api/ai/next-task          — Recommend the single best next task to focus on (Groq)
 *  POST /api/ai/compare-prioritize — Side-by-side Priority Analysis (Gemini vs Groq)
 *  POST /api/ai/compare-next-task  — Side-by-side "What Should I Do Next?" (Gemini vs Groq)
 *
 * Design decisions:
 *  • All AI calls are made server-side — API keys never reach the browser.
 *  • In compare endpoints, both providers receive identical prompts in parallel via Promise.allSettled,
 *    so one provider's error never blocks the other.
 *  • Speed (ms), Accuracy (/10), and Clarity (/10) are computed from actual model outputs.
 */

const Groq = require("groq-sdk");
const { GoogleGenerativeAI } = require("@google/generative-ai");

// Lazy singletons so the SDKs are only constructed when actually needed
let groqClient = null;

function getGroqClient(apiKeyOverride) {
    if (apiKeyOverride) {
        return new Groq({ apiKey: apiKeyOverride });
    }
    if (!groqClient) {
        const apiKey = process.env.GROQ_API_KEY;
        if (!apiKey) {
            throw new Error("GROQ_API_KEY environment variable is not set.");
        }
        groqClient = new Groq({ apiKey });
    }
    return groqClient;
}

let geminiClient = null;

function getGeminiClient(apiKeyOverride) {
    const apiKey = apiKeyOverride || process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error("GEMINI_API_KEY environment variable is not set.");
    }
    if (apiKeyOverride) {
        return new GoogleGenerativeAI(apiKeyOverride);
    }
    if (!geminiClient) {
        geminiClient = new GoogleGenerativeAI(apiKey);
    }
    return geminiClient;
}

// ─── Shared helpers ──────────────────────────────────────────────────────────

function buildTaskSummary(task, now = new Date()) {
    const parts = [];

    parts.push(`ID: ${task.id || "unknown"}`);
    parts.push(`Title: "${task.title || "Untitled"}"`);

    if (task.description && task.description.trim()) {
        const snippet = task.description.trim().slice(0, 120);
        parts.push(`Description: "${snippet}${task.description.length > 120 ? "…" : ""}"`);
    }

    if (task.dueDate) {
        const due = new Date(task.dueDate);
        if (!isNaN(due.getTime())) {
            const diffMs = due - now;
            const diffDays = Math.round(diffMs / 86_400_000);
            if (diffDays < 0) {
                parts.push(`Deadline: OVERDUE by ${Math.abs(diffDays)} day(s)`);
            } else if (diffDays === 0) {
                parts.push("Deadline: DUE TODAY");
            } else {
                parts.push(`Deadline: in ${diffDays} day(s)`);
            }
        }
    } else {
        parts.push("Deadline: not set");
    }

    if (task.priority) parts.push(`Current priority: ${task.priority}`);
    if (task.status) parts.push(`Status: ${task.status}`);
    if (task.category) parts.push(`Category: ${task.category}`);

    return parts.join(" | ");
}

/**
 * Call Groq with JSON output, returning { model, latencyMs, data }.
 */
async function callGroqJSONWithMeta(systemPrompt, userPrompt, customKey, timeoutMs = 20_000, maxTokens = 1024) {
    const startTime = Date.now();
    const groq = getGroqClient(customKey);

    const candidateModels = [
        process.env.GROQ_MODEL,
        "qwen/qwen3.8-27b",
        "llama-3.3-70b-versatile",
        "llama-3.1-8b-instant",
    ].filter(Boolean);

    const modelsToTry = [...new Set(candidateModels)];
    let lastError = null;

    for (const model of modelsToTry) {
        try {
            const responseP = groq.chat.completions.create({
                model,
                messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: userPrompt },
                ],
                temperature: 0.3,
                max_tokens: maxTokens,
                response_format: { type: "json_object" },
            });

            const timeoutP = new Promise((_, reject) =>
                setTimeout(() => reject(new Error("Groq API timeout")), timeoutMs)
            );

            const response = await Promise.race([responseP, timeoutP]);
            const latencyMs = Date.now() - startTime;
            const raw = response.choices?.[0]?.message?.content || "";

            let parsed;
            try {
                parsed = JSON.parse(raw);
            } catch {
                throw new Error(`Groq returned non-JSON content: ${raw.slice(0, 200)}`);
            }

            return { model, latencyMs, data: parsed };
        } catch (err) {
            lastError = err;
            const isModelNotFound =
                err.status === 404 ||
                err.code === "model_not_found" ||
                err.code === "model_decommissioned" ||
                (err.message && err.message.includes("does not exist"));

            if (isModelNotFound) {
                console.warn(`Groq model '${model}' not available, attempting fallback...`);
                continue;
            }
            throw err;
        }
    }

    throw lastError || new Error("All Groq model attempts failed.");
}

async function callGroqJSON(systemPrompt, userPrompt, timeoutMs = 20_000) {
    const res = await callGroqJSONWithMeta(systemPrompt, userPrompt, null, timeoutMs);
    return res.data;
}

/**
 * Call Google Gemini with JSON output, returning { model, latencyMs, data }.
 * Combines systemPrompt + userPrompt into a single content block to avoid
 * systemInstruction overhead. Falls back across model variants on 404/503/429/timeout.
 */
async function callGeminiJSONWithMeta(systemPrompt, userPrompt, customKey, timeoutMs = 60_000) {
    const startTime = Date.now();
    const genAI = getGeminiClient(customKey);

    // Fastest models first — lite variants are ~1.5s vs ~3.5s for full flash
    const candidateModels = [
        process.env.GEMINI_MODEL,
        "gemini-3.5-flash-lite",   // ~1.5s — fastest
        "gemini-3.1-flash-lite",   // ~1.6s — fast
        "gemini-3.5-flash",        // ~3.5s — reliable
        "gemini-3-flash-preview",  // ~3.4s — fallback
        "gemini-3.7-flash",
        "gemini-3.8-flash",
    ].filter(Boolean);

    const modelsToTry = [...new Set(candidateModels)];
    let lastError = null;

    for (const modelName of modelsToTry) {
        try {
            // No systemInstruction parameter — merge into one content block to
            // eliminate the extra round-trip overhead that caused timeouts.
            const model = genAI.getGenerativeModel({
                model: modelName,
                generationConfig: {
                    responseMimeType: "application/json",
                    temperature: 0.3,
                },
            });

            const combinedPrompt = `${systemPrompt}\n\n---\n\n${userPrompt}`;

            const timeoutP = new Promise((_, reject) =>
                setTimeout(() => reject(new Error(`Gemini API timeout after ${timeoutMs / 1000}s`)), timeoutMs)
            );

            const result = await Promise.race([model.generateContent(combinedPrompt), timeoutP]);
            const latencyMs = Date.now() - startTime;
            const responseText = result.response.text();

            let parsed;
            try {
                parsed = JSON.parse(responseText);
            } catch {
                const match = responseText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
                if (match) {
                    parsed = JSON.parse(match[1]);
                } else {
                    throw new Error(`Gemini returned non-JSON content: ${responseText.slice(0, 200)}`);
                }
            }

            return { model: modelName, latencyMs, data: parsed };
        } catch (err) {
            lastError = err;
            const msg = err.message || "";
            const shouldFallback =
                err.status === 404 ||
                err.status === 503 ||
                err.status === 429 ||
                msg.includes("not found") ||
                msg.includes("no longer available") ||
                msg.includes("unsupported") ||
                msg.includes("high demand") ||
                msg.includes("Service Unavailable") ||
                msg.includes("timeout"); // also try next (faster) model on timeout

            if (shouldFallback) {
                console.warn(`Gemini model '${modelName}' failed (${err.status || msg.slice(0, 60)}), trying next...`);
                continue;
            }
            throw err;
        }
    }

    throw lastError || new Error("All Gemini model attempts failed.");
}

// ─── Input validators ─────────────────────────────────────────────────────────

function isValidTaskList(tasks) {
    return Array.isArray(tasks) && tasks.length > 0 && tasks.length <= 50;
}

function isNonEmptyString(val, maxLen = 2000) {
    return typeof val === "string" && val.trim().length > 0 && val.length <= maxLen;
}

// ─── Prompt builders ─────────────────────────────────────────────────────────

function buildPrioritizePrompts(pendingTasks, now = new Date()) {
    const taskSummaries = pendingTasks
        .map((t, i) => `${i + 1}. ${buildTaskSummary(t, now)}`)
        .join("\n");

    const systemPrompt = `You are a smart task prioritisation engine for a productivity application.
Analyse the provided task list and return a JSON object with this exact shape:

{
  "recommendations": [
    {
      "id": "<task id>",
      "suggestedPriority": "High" | "Medium" | "Low",
      "suggestedOrder": <integer starting at 1, 1 = do first>,
      "reason": "<one concise sentence explaining why>"
    }
  ],
  "summary": "<2-3 sentence overview of the prioritisation rationale>"
}

Rules:
- Assign suggestedOrder 1 to the most critical task.
- Consider deadline proximity, overdue status, urgency keywords in the title/description, and category.
- Keep reasons short (max 20 words), clear, and actionable — no jargon.
- Never suggest a task should have a lower order just because it already has a high priority; if it is overdue and high priority, it stays near the top.
- Do not include completed tasks in the output.
- Return ONLY the JSON object, no extra text.`;

    const userPrompt = `Here are the tasks to prioritise:\n\n${taskSummaries}`;
    return { systemPrompt, userPrompt };
}

function buildNextTaskPrompts(pendingTasks, now = new Date()) {
    const taskSummaries = pendingTasks
        .map((t, i) => `${i + 1}. ${buildTaskSummary(t, now)}`)
        .join("\n");

    const systemPrompt = `You are a productivity coach AI for a task management app.
Given a list of pending tasks, choose the SINGLE best task the user should focus on right now.

Return ONLY this JSON object:
{
  "id": "<task id of the recommended task>",
  "title": "<title of the recommended task>",
  "reason": "<2-3 sentences explaining why this is the best task to do now>",
  "urgencyScore": <integer 1-10, where 10 is most urgent>
}

Consider: overdue tasks first, then today's deadline tasks, then high priority, then workload balance.
Be specific in your reason. Avoid generic advice like "this is important". Mention the deadline or priority level.`;

    const userPrompt = `Pending tasks:\n\n${taskSummaries}\n\nWhich single task should the user focus on right now?`;
    return { systemPrompt, userPrompt };
}

// ─── Objective Evaluation Metrics ────────────────────────────────────────────

function computeNextTaskMetrics(pendingTasks, parsed, latencyMs) {
    const validIds = new Set(pendingTasks.map((t) => String(t.id)));
    const matchedTask = pendingTasks.find((t) => String(t.id) === String(parsed.id));

    // Accuracy (out of 10): valid task ID, valid urgencyScore, overdue/priority alignment
    let accuracy = 6.0;
    if (matchedTask && validIds.has(String(parsed.id))) accuracy += 2.0;
    if (typeof parsed.urgencyScore === "number" && parsed.urgencyScore >= 1 && parsed.urgencyScore <= 10) {
        accuracy += 1.0;
    }
    if (matchedTask) {
        const hasOverdue = pendingTasks.some((t) => t.dueDate && new Date(t.dueDate) < new Date());
        const pickedOverdue = matchedTask.dueDate && new Date(matchedTask.dueDate) < new Date();
        if (!hasOverdue || pickedOverdue || matchedTask.priority === "High" || matchedTask.priority === "Urgent") {
            accuracy += 1.0;
        } else {
            accuracy += 0.4;
        }
    }
    accuracy = Math.max(5.0, Math.min(10.0, Math.round(accuracy * 10) / 10));

    // Clarity (out of 10): specific reasoning referencing deadline/priority/title, concise length
    const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : "";
    let clarity = 6.5;
    if (reason.length >= 40 && reason.length <= 320) clarity += 1.5;
    else if (reason.length > 15) clarity += 0.7;

    const specificityTerms = ["overdue", "deadline", "due", "priority", "urgent", "high", "today", "first", "critical"];
    const lowerReason = reason.toLowerCase();
    const hits = specificityTerms.filter((w) => lowerReason.includes(w)).length;
    clarity += Math.min(2.0, hits * 0.6);
    clarity = Math.max(5.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return {
        speedMs: latencyMs,
        accuracy,
        clarity,
    };
}

function computePrioritizeMetrics(pendingTasks, validRecs, summary, latencyMs) {
    const expectedIds = new Set(pendingTasks.map((t) => String(t.id)));
    const returnedIds = new Set(validRecs.map((r) => String(r.id)));

    // Accuracy (out of 10): task ID coverage, valid order sequence, no hallucinated IDs
    let matchedCount = 0;
    returnedIds.forEach((id) => {
        if (expectedIds.has(id)) matchedCount++;
    });
    const coverageRatio = expectedIds.size > 0 ? matchedCount / expectedIds.size : 1;
    let accuracy = 6.0 + coverageRatio * 3.0;

    // Bonus for sequential ordering starting at 1
    if (validRecs.length > 0 && validRecs[0].suggestedOrder === 1) {
        accuracy += 1.0;
    }
    accuracy = Math.max(5.0, Math.min(10.0, Math.round(accuracy * 10) / 10));

    // Clarity (out of 10): concise reasons (<= 25 words), non-empty summary
    let clarity = 6.0;
    if (validRecs.length > 0) {
        const conciseReasons = validRecs.filter((r) => {
            const words = (r.reason || "").trim().split(/\s+/).filter(Boolean).length;
            return words >= 4 && words <= 26;
        }).length;
        clarity += (conciseReasons / validRecs.length) * 2.5;
    }
    if (typeof summary === "string" && summary.trim().length >= 30) {
        clarity += 1.5;
    }
    clarity = Math.max(5.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return {
        speedMs: latencyMs,
        accuracy,
        clarity,
    };
}

// ─── Single-Provider Controllers (preserved for compatibility) ────────────────

const prioritizeTasks = async (req, res, next) => {
    try {
        const { tasks } = req.body;

        if (!isValidTaskList(tasks)) {
            return res.status(400).json({
                success: false,
                message: "tasks must be a non-empty array of up to 50 task objects.",
            });
        }

        for (const t of tasks) {
            if (!t.id || !isNonEmptyString(t.title, 200)) {
                return res.status(400).json({
                    success: false,
                    message: "Each task must have an id and a non-empty title.",
                });
            }
        }

        const pendingTasks = tasks.filter(
            (t) => t.status !== "Completed" && t.status !== "Done"
        );

        if (pendingTasks.length === 0) {
            return res.status(200).json({
                success: true,
                data: {
                    recommendations: [],
                    summary: "All tasks are already completed — nothing to prioritise.",
                },
            });
        }

        const { systemPrompt, userPrompt } = buildPrioritizePrompts(pendingTasks);

        let parsed;
        try {
            parsed = await callGroqJSON(systemPrompt, userPrompt);
        } catch (err) {
            const isRateLimit = err.status === 429 || err.message?.includes("rate");
            return res.status(isRateLimit ? 503 : 502).json({
                success: false,
                message: isRateLimit
                    ? "AI service is temporarily rate-limited. Please try again shortly."
                    : `AI service error: ${err.message}`,
            });
        }

        if (!Array.isArray(parsed.recommendations)) {
            return res.status(502).json({
                success: false,
                message: "AI returned an unexpected response format.",
            });
        }

        const allowedPriorities = ["High", "Medium", "Low"];
        const validRecs = parsed.recommendations
            .filter((r) => r.id && allowedPriorities.includes(r.suggestedPriority))
            .map((r) => ({
                id: String(r.id),
                suggestedPriority: r.suggestedPriority,
                suggestedOrder: Number(r.suggestedOrder) || 999,
                reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : "",
            }))
            .sort((a, b) => a.suggestedOrder - b.suggestedOrder);

        return res.status(200).json({
            success: true,
            data: {
                recommendations: validRecs,
                summary:
                    typeof parsed.summary === "string"
                        ? parsed.summary.slice(0, 500)
                        : "",
            },
        });
    } catch (err) {
        next(err);
    }
};

const getNextTask = async (req, res, next) => {
    try {
        const { tasks } = req.body;

        if (!isValidTaskList(tasks)) {
            return res.status(400).json({
                success: false,
                message: "tasks must be a non-empty array of up to 50 task objects.",
            });
        }

        const pendingTasks = tasks.filter(
            (t) => t.status !== "Completed" && t.status !== "Done"
        );

        if (pendingTasks.length === 0) {
            return res.status(200).json({
                success: true,
                data: {
                    recommendation: null,
                    message: "All tasks are completed! Nothing pending right now.",
                },
            });
        }

        const { systemPrompt, userPrompt } = buildNextTaskPrompts(pendingTasks);

        let parsed;
        try {
            parsed = await callGroqJSON(systemPrompt, userPrompt);
        } catch (err) {
            const isRateLimit = err.status === 429 || err.message?.includes("rate");
            return res.status(isRateLimit ? 503 : 502).json({
                success: false,
                message: isRateLimit
                    ? "AI service is temporarily rate-limited. Please try again shortly."
                    : `AI service error: ${err.message}`,
            });
        }

        if (!parsed.id || !parsed.reason) {
            return res.status(502).json({
                success: false,
                message: "AI returned an unexpected response format.",
            });
        }

        return res.status(200).json({
            success: true,
            data: {
                recommendation: {
                    id: String(parsed.id),
                    title: typeof parsed.title === "string" ? parsed.title.slice(0, 200) : "",
                    reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 500) : "",
                    urgencyScore: Math.min(10, Math.max(1, Number(parsed.urgencyScore) || 5)),
                },
            },
        });
    } catch (err) {
        next(err);
    }
};

// ─── Side-by-Side Comparison Controllers (Gemini vs Groq) ───────────────────

/**
 * POST /api/ai/compare-next-task
 * Runs identical prompts on Google Gemini and Groq in parallel,
 * returning side-by-side recommendations with speed (ms), accuracy, and clarity.
 */
const compareNextTask = async (req, res, next) => {
    try {
        const { tasks, geminiApiKey, groqApiKey } = req.body;

        if (!isValidTaskList(tasks)) {
            return res.status(400).json({
                success: false,
                message: "tasks must be a non-empty array of up to 50 task objects.",
            });
        }

        const pendingTasks = tasks.filter(
            (t) => t.status !== "Completed" && t.status !== "Done"
        );

        if (pendingTasks.length === 0) {
            return res.status(200).json({
                success: true,
                data: {
                    empty: true,
                    message: "All tasks are completed! Nothing pending right now.",
                    gemini: null,
                    groq: null,
                },
            });
        }

        const { systemPrompt, userPrompt } = buildNextTaskPrompts(pendingTasks);

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey),
        ]);

        const formatResult = (settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || !data.id || !data.reason) {
                    return {
                        status: "error",
                        model,
                        responseTimeMs: latencyMs,
                        recommendation: null,
                        metrics: null,
                        error: "Model returned an incomplete response format.",
                    };
                }
                const recommendation = {
                    id: String(data.id),
                    title: typeof data.title === "string" ? data.title.slice(0, 200) : "",
                    reason: typeof data.reason === "string" ? data.reason.slice(0, 500) : "",
                    urgencyScore: Math.min(10, Math.max(1, Number(data.urgencyScore) || 5)),
                };
                const metrics = computeNextTaskMetrics(pendingTasks, recommendation, latencyMs);
                return {
                    status: "success",
                    model,
                    responseTimeMs: latencyMs,
                    recommendation,
                    metrics,
                    error: null,
                };
            }
            return {
                status: "error",
                model: defaultModel,
                responseTimeMs: null,
                recommendation: null,
                metrics: null,
                error: settled.reason?.message || "AI request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                empty: false,
                gemini: formatResult(geminiSettled, process.env.GEMINI_MODEL || "gemini-3.8-flash"),
                groq: formatResult(groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

/**
 * POST /api/ai/compare-prioritize
 * Runs identical priority analysis prompts on Google Gemini and Groq in parallel,
 * returning side-by-side recommendations with speed (ms), accuracy, and clarity.
 */
const comparePrioritize = async (req, res, next) => {
    try {
        const { tasks, geminiApiKey, groqApiKey } = req.body;

        if (!isValidTaskList(tasks)) {
            return res.status(400).json({
                success: false,
                message: "tasks must be a non-empty array of up to 50 task objects.",
            });
        }

        for (const t of tasks) {
            if (!t.id || !isNonEmptyString(t.title, 200)) {
                return res.status(400).json({
                    success: false,
                    message: "Each task must have an id and a non-empty title.",
                });
            }
        }

        const pendingTasks = tasks.filter(
            (t) => t.status !== "Completed" && t.status !== "Done"
        );

        if (pendingTasks.length === 0) {
            return res.status(200).json({
                success: true,
                data: {
                    empty: true,
                    message: "All tasks are already completed — nothing to prioritise.",
                    gemini: null,
                    groq: null,
                },
            });
        }

        const { systemPrompt, userPrompt } = buildPrioritizePrompts(pendingTasks);

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey),
        ]);

        const allowedPriorities = ["High", "Medium", "Low"];
        const formatResult = (settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || !Array.isArray(data.recommendations)) {
                    return {
                        status: "error",
                        model,
                        responseTimeMs: latencyMs,
                        recommendations: [],
                        summary: "",
                        metrics: null,
                        error: "Model returned an unexpected response format.",
                    };
                }
                const validRecs = data.recommendations
                    .filter((r) => r.id && allowedPriorities.includes(r.suggestedPriority))
                    .map((r) => ({
                        id: String(r.id),
                        suggestedPriority: r.suggestedPriority,
                        suggestedOrder: Number(r.suggestedOrder) || 999,
                        reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : "",
                    }))
                    .sort((a, b) => a.suggestedOrder - b.suggestedOrder);

                const summary = typeof data.summary === "string" ? data.summary.slice(0, 500) : "";
                const metrics = computePrioritizeMetrics(pendingTasks, validRecs, summary, latencyMs);

                return {
                    status: "success",
                    model,
                    responseTimeMs: latencyMs,
                    recommendations: validRecs,
                    summary,
                    metrics,
                    error: null,
                };
            }
            return {
                status: "error",
                model: defaultModel,
                responseTimeMs: null,
                recommendations: [],
                summary: "",
                metrics: null,
                error: settled.reason?.message || "AI request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                empty: false,
                gemini: formatResult(geminiSettled, process.env.GEMINI_MODEL || "gemini-3.8-flash"),
                groq: formatResult(groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

// ─── Dual-Engine AI Feature 2: AI Task Breakdown ────────────────────────────

function computeBreakdownMetrics(subtasks, summary, targetCountMin, latencyMs) {
    let quality = 5.5;
    if (subtasks.length >= targetCountMin) quality += 2.0;
    else if (subtasks.length >= 2) quality += 1.0;

    const wellFormed = subtasks.filter(
        (s) => s.title.length >= 6 && s.notes.length >= 12 && s.estimatedMinutes >= 5
    ).length;
    if (subtasks.length > 0) {
        quality += (wellFormed / subtasks.length) * 2.5;
    }
    quality = Math.max(4.0, Math.min(10.0, Math.round(quality * 10) / 10));

    let clarity = 6.0;
    if (typeof summary === "string" && summary.trim().length >= 25) clarity += 1.5;
    const conciseTitles = subtasks.filter((s) => {
        const words = s.title.trim().split(/\s+/).length;
        return words >= 2 && words <= 12;
    }).length;
    if (subtasks.length > 0) {
        clarity += (conciseTitles / subtasks.length) * 2.5;
    }
    clarity = Math.max(4.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return { speedMs: latencyMs, accuracy: quality, clarity };
}

/**
 * POST /api/ai/compare-breakdown
 * Breaks a complex task into ordered, time-estimated, priority-tagged subtasks
 * using Google Gemini and Groq in parallel.
 */
const compareBreakdown = async (req, res, next) => {
    try {
        const {
            title,
            description = "",
            complexity = "Moderate",
            dueDate = "",
            geminiApiKey,
            groqApiKey,
        } = req.body;

        if (!isNonEmptyString(title, 200)) {
            return res.status(400).json({
                success: false,
                message: "Task title is required and must be under 200 characters.",
            });
        }

        if (typeof description !== "string" || description.length > 2000) {
            return res.status(400).json({
                success: false,
                message: "Description must be a string up to 2000 characters.",
            });
        }

        const validComplexities = ["Simple", "Moderate", "Complex"];
        const chosenComplexity = validComplexities.includes(complexity) ? complexity : "Moderate";
        const countRange =
            chosenComplexity === "Simple"
                ? "3 to 5"
                : chosenComplexity === "Complex"
                ? "6 to 9"
                : "5 to 7";
        const minCount = chosenComplexity === "Simple" ? 3 : chosenComplexity === "Complex" ? 6 : 5;
        const todayStr = new Date().toISOString().split("T")[0];

        const systemPrompt = `You are a project planning assistant for a task manager app.
Break down the given task into ${countRange} concrete, logical, sequential subtasks.

Return ONLY valid JSON with this exact schema:
{
  "summary": "<1-2 sentence overview of how the task was divided>",
  "subtasks": [
    {
      "order": <integer starting at 1>,
      "title": "<short action-oriented subtask title, max 80 chars>",
      "notes": "<1-2 sentences explaining actionable steps and deliverables>",
      "estimatedMinutes": <integer between 10 and 480>,
      "suggestedPriority": "Urgent" | "High" | "Medium" | "Low",
      "suggestedDueDate": "<YYYY-MM-DD>"
    }
  ]
}

Rules:
- Today is ${todayStr}${dueDate ? ` and the parent target deadline is ${dueDate}` : ""}.
- Order subtasks logically from research/setup through execution to verification.
- Keep subtask titles crisp and verb-led (e.g., "Design database schema", "Write unit tests").
- Ensure estimatedMinutes are realistic.
- Return ONLY JSON, no markdown or commentary.`;

        const userPrompt = `Task Title: "${title.trim()}"
Complexity Level: ${chosenComplexity}
${dueDate ? `Target Deadline: ${dueDate}\n` : ""}Description: "${description.trim() || "No additional description provided."}"

Generate ${countRange} structured subtasks.`;

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey, 25_000, 2048),
        ]);

        const allowedPriorities = ["Urgent", "High", "Medium", "Low"];
        const formatBreakdown = (settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || !Array.isArray(data.subtasks) || data.subtasks.length === 0) {
                    return {
                        status: "error",
                        model,
                        responseTimeMs: latencyMs,
                        summary: "",
                        subtasks: [],
                        metrics: null,
                        error: "Model returned no structured subtasks.",
                    };
                }

                const subtasks = data.subtasks
                    .filter((s) => s && typeof s.title === "string" && s.title.trim())
                    .map((s, idx) => ({
                        order: Number(s.order) || idx + 1,
                        title: s.title.trim().slice(0, 140),
                        notes: typeof s.notes === "string" ? s.notes.trim().slice(0, 400) : "",
                        estimatedMinutes: Math.min(480, Math.max(5, Math.round(Number(s.estimatedMinutes) || 30))),
                        suggestedPriority: allowedPriorities.includes(s.suggestedPriority)
                            ? s.suggestedPriority
                            : chosenComplexity === "Complex"
                            ? "High"
                            : "Medium",
                        suggestedDueDate:
                            typeof s.suggestedDueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.suggestedDueDate.trim())
                                ? s.suggestedDueDate.trim()
                                : dueDate || todayStr,
                    }))
                    .sort((a, b) => a.order - b.order)
                    .map((s, idx) => ({ ...s, order: idx + 1 }));

                const summary = typeof data.summary === "string" ? data.summary.trim().slice(0, 500) : "";
                const metrics = computeBreakdownMetrics(subtasks, summary, minCount, latencyMs);

                return {
                    status: "success",
                    model,
                    responseTimeMs: latencyMs,
                    summary,
                    subtasks,
                    metrics,
                    error: null,
                };
            }
            return {
                status: "error",
                model: defaultModel,
                responseTimeMs: null,
                summary: "",
                subtasks: [],
                metrics: null,
                error: settled.reason?.message || "AI breakdown request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                gemini: formatBreakdown(geminiSettled, process.env.GEMINI_MODEL || "gemini-3.5-flash"),
                groq: formatBreakdown(groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

// ─── Dual-Engine AI Feature 3: TaskSense AI ──────────────────────────────────

function computeTaskSenseMetrics(data, latencyMs) {
    let quality = 5.5;
    if (data.estimated_hours && data.estimated_hours.minimum > 0 && data.estimated_hours.maximum >= data.estimated_hours.minimum) {
        quality += 1.5;
    }
    if (Array.isArray(data.required_skills) && data.required_skills.length > 0) quality += 1.0;
    if (Array.isArray(data.required_resources) && data.required_resources.length > 0) quality += 1.0;
    if (Array.isArray(data.recommendations) && data.recommendations.length >= 2) quality += 1.0;
    quality = Math.max(4.0, Math.min(10.0, Math.round(quality * 10) / 10));

    let clarity = 6.0;
    if (typeof data.explanation === "string" && data.explanation.trim().length >= 35) clarity += 2.0;
    if (Array.isArray(data.assumptions) && data.assumptions.length >= 1) clarity += 1.0;
    if (Array.isArray(data.risk_warnings) && data.risk_warnings.length >= 1) clarity += 1.0;
    clarity = Math.max(4.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return { speedMs: latencyMs, accuracy: quality, clarity };
}

/**
 * POST /api/ai/tasksense/compare
 * Analyses a task's description, deadline, urgency, completion status & workload context
 * to estimate effort, difficulty, skills, risks, and improvements via Gemini & Groq.
 */
const compareTaskSense = async (req, res, next) => {
    try {
        const {
            taskDescription,
            experienceLevel = "Intermediate",
            additionalRequirements = "",
            taskContext = null,
            geminiApiKey,
            groqApiKey,
        } = req.body;

        if (!isNonEmptyString(taskDescription, 2000)) {
            return res.status(400).json({
                success: false,
                message: "taskDescription is required and cannot exceed 2000 characters.",
            });
        }

        if (typeof additionalRequirements !== "string" || additionalRequirements.length > 2000) {
            return res.status(400).json({
                success: false,
                message: "additionalRequirements cannot exceed 2000 characters.",
            });
        }

        const validLevels = ["Beginner", "Intermediate", "Advanced"];
        const chosenLevel = validLevels.includes(experienceLevel) ? experienceLevel : "Intermediate";

        const contextBlock = taskContext
            ? `\nTask Metadata & Workload Context:\n- Title: ${taskContext.title || "N/A"}\n- Current Priority: ${taskContext.priority || "N/A"}\n- Status: ${taskContext.status || "N/A"}\n- Due Date: ${taskContext.dueDate || "Not set"}\n- Active Workspace Queue: ${taskContext.pendingCount ?? "N/A"} pending, ${taskContext.overdueCount ?? "N/A"} overdue, ${taskContext.completedCount ?? "N/A"} completed`
            : "";

        const systemPrompt = `You are TaskSense AI, a senior technical estimator and productivity analyst.
Examine the task details, experience level, constraints, deadlines, and completion status to provide realistic estimates, identify potential blockers/risks, and recommend improvements.

Return ONLY valid JSON matching this exact structure:
{
  "estimated_hours": { "minimum": <number>, "maximum": <number> },
  "difficulty": "Easy" | "Medium" | "Hard",
  "effort": "Low" | "Moderate" | "High",
  "complexity": "Simple" | "Intermediate" | "Complex",
  "required_skills": ["<skill 1>", "<skill 2>", "<skill 3>"],
  "required_resources": ["<tool or resource 1>", "<tool or resource 2>"],
  "recommendations": ["<practical recommendation 1>", "<practical recommendation 2>", "<practical recommendation 3>"],
  "risk_warnings": ["<potential problem, deadline risk, or dependency bottleneck>"],
  "workload_insights": "<1-2 concise sentences assessing workload impact, urgency, and importance>",
  "explanation": "<2-3 sentence rationale for the time estimate calibrated for the experience level>",
  "assumptions": ["<assumption 1>", "<assumption 2>"]
}

Rules:
- Ensure estimated_hours.minimum <= estimated_hours.maximum and both are positive numbers.
- If the task has a tight/overdue deadline or unclear scope, explicitly flag it in risk_warnings.
- Return ONLY the JSON object.`;

        const userPrompt = `Experience Level: ${chosenLevel}
Task Description:
"${taskDescription.trim()}"
${additionalRequirements.trim() ? `\nAdditional Requirements / Deadlines:\n"${additionalRequirements.trim()}"` : ""}${contextBlock}`;

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey, 25_000, 1536),
        ]);

        const normalizeEnum = (val, allowed, fallback) =>
            allowed.includes(val) ? val : fallback;

        const formatTaskSense = (provider, settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || !data.estimated_hours) {
                    return {
                        provider,
                        model,
                        success: false,
                        responseTimeMs: latencyMs,
                        data: null,
                        metrics: null,
                        error: "Model returned an incomplete TaskSense analysis.",
                    };
                }

                const minH = Math.max(0.5, Number(data.estimated_hours.minimum) || 1);
                const maxH = Math.max(minH, Number(data.estimated_hours.maximum) || minH + 1);

                const cleanData = {
                    estimated_hours: {
                        minimum: Math.round(minH * 10) / 10,
                        maximum: Math.round(maxH * 10) / 10,
                    },
                    difficulty: normalizeEnum(data.difficulty, ["Easy", "Medium", "Hard"], "Medium"),
                    effort: normalizeEnum(data.effort, ["Low", "Moderate", "High"], "Moderate"),
                    complexity: normalizeEnum(data.complexity, ["Simple", "Intermediate", "Complex"], "Intermediate"),
                    required_skills: Array.isArray(data.required_skills)
                        ? data.required_skills.filter((s) => typeof s === "string").slice(0, 8)
                        : [],
                    required_resources: Array.isArray(data.required_resources)
                        ? data.required_resources.filter((s) => typeof s === "string").slice(0, 8)
                        : [],
                    recommendations: Array.isArray(data.recommendations)
                        ? data.recommendations.filter((s) => typeof s === "string").slice(0, 6)
                        : [],
                    risk_warnings: Array.isArray(data.risk_warnings)
                        ? data.risk_warnings.filter((s) => typeof s === "string").slice(0, 5)
                        : [],
                    workload_insights:
                        typeof data.workload_insights === "string"
                            ? data.workload_insights.trim().slice(0, 400)
                            : "",
                    explanation:
                        typeof data.explanation === "string"
                            ? data.explanation.trim().slice(0, 600)
                            : "",
                    assumptions: Array.isArray(data.assumptions)
                        ? data.assumptions.filter((s) => typeof s === "string").slice(0, 6)
                        : [],
                };

                return {
                    provider,
                    model,
                    success: true,
                    responseTimeMs: latencyMs,
                    data: cleanData,
                    metrics: computeTaskSenseMetrics(cleanData, latencyMs),
                    error: null,
                };
            }

            return {
                provider,
                model: defaultModel,
                success: false,
                responseTimeMs: 0,
                data: null,
                metrics: null,
                error: settled.reason?.message || "TaskSense analysis request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                gemini: formatTaskSense("gemini", geminiSettled, process.env.GEMINI_MODEL || "gemini-3.5-flash"),
                groq: formatTaskSense("groq", groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

// ─── Dual-Engine AI Feature 4: Task Description Improver ─────────────────────

function computeDescriptionImproverMetrics(originalText, improvedText, highlights, latencyMs) {
    let quality = 5.5;
    if (improvedText.trim().length > originalText.trim().length && improvedText.trim().length >= 40) {
        quality += 2.0;
    }
    if (Array.isArray(highlights) && highlights.length >= 2) quality += 1.5;
    if (improvedText.includes("-") || improvedText.includes("•") || /\n/.test(improvedText)) {
        quality += 1.0;
    }
    quality = Math.max(4.0, Math.min(10.0, Math.round(quality * 10) / 10));

    let clarity = 6.5;
    const actionVerbs = ["implement", "verify", "test", "update", "ensure", "create", "review", "deliver", "define", "resolve"];
    const lower = improvedText.toLowerCase();
    const verbHits = actionVerbs.filter((v) => lower.includes(v)).length;
    clarity += Math.min(2.0, verbHits * 0.7);
    if (improvedText.length >= 60 && improvedText.length <= 1800) clarity += 1.5;
    clarity = Math.max(4.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return { speedMs: latencyMs, accuracy: quality, clarity };
}

/**
 * POST /api/ai/compare-improve-description
 * Rewrites rough/unclear task descriptions into clear, actionable specifications
 * using Google Gemini and Groq side by side.
 */
const compareImproveDescription = async (req, res, next) => {
    try {
        const {
            description,
            focus = "balanced",
            taskTitle = "",
            geminiApiKey,
            groqApiKey,
        } = req.body;

        if (!isNonEmptyString(description, 2500)) {
            return res.status(400).json({
                success: false,
                message: "Task description is required and cannot exceed 2500 characters.",
            });
        }

        const focusInstructions = {
            balanced: "Improve grammar, clarity, professional tone, and add clear actionable acceptance criteria.",
            clarity: "Maximize clarity and remove ambiguity while keeping the wording concise and easy to scan.",
            details: "Expand with relevant technical/implementation details, edge cases, and verification steps without changing intent.",
            actionable: "Structure into explicit action steps and measurable done criteria.",
        };
        const chosenFocus = focusInstructions[focus] ? focus : "balanced";

        const systemPrompt = `You are an expert technical writer and product manager.
Rewrite the user's rough task description into a clear, professional, actionable task specification while strictly preserving the user's original intention.

Improvement Goal: ${focusInstructions[chosenFocus]}

Return ONLY valid JSON with this exact schema:
{
  "improved": "<clear, structured, actionable rewritten description>",
  "highlights": [
    "<specific improvement applied #1>",
    "<specific improvement applied #2>",
    "<specific improvement applied #3>"
  ],
  "indicators": [
    { "category": "Grammar", "scoreBefore": <0-100>, "scoreAfter": <0-100>, "note": "<brief note>" },
    { "category": "Clarity", "scoreBefore": <0-100>, "scoreAfter": <0-100>, "note": "<brief note>" },
    { "category": "Professional tone", "scoreBefore": <0-100>, "scoreAfter": <0-100>, "note": "<brief note>" },
    { "category": "Sentence structure", "scoreBefore": <0-100>, "scoreAfter": <0-100>, "note": "<brief note>" },
    { "category": "Actionability", "scoreBefore": <0-100>, "scoreAfter": <0-100>, "note": "<brief note>" }
  ]
}

Rules:
- Preserve all facts and scope from the original description; never invent deadlines or owners not implied.
- Use clean bullet points or short paragraphs inside "improved".
- Return ONLY JSON.`;

        const userPrompt = `${taskTitle ? `Task Title: "${taskTitle}"\n` : ""}Original Description:\n"${description.trim()}"`;

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey, 25_000, 1536),
        ]);

        const formatImprover = (settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || typeof data.improved !== "string" || !data.improved.trim()) {
                    return {
                        status: "error",
                        model,
                        responseTimeMs: latencyMs,
                        improved: "",
                        highlights: [],
                        indicators: [],
                        metrics: null,
                        error: "Model failed to return an improved description.",
                    };
                }

                const improved = data.improved.trim().slice(0, 3000);
                const highlights = Array.isArray(data.highlights)
                    ? data.highlights.filter((h) => typeof h === "string").slice(0, 6)
                    : [];
                const indicators = Array.isArray(data.indicators)
                    ? data.indicators
                          .filter((i) => i && typeof i.category === "string")
                          .slice(0, 5)
                          .map((i) => ({
                              category: i.category,
                              scoreBefore: Math.min(100, Math.max(0, Number(i.scoreBefore) || 40)),
                              scoreAfter: Math.min(100, Math.max(0, Number(i.scoreAfter) || 90)),
                              note: typeof i.note === "string" ? i.note.slice(0, 160) : "",
                          }))
                    : [];

                return {
                    status: "success",
                    model,
                    responseTimeMs: latencyMs,
                    improved,
                    highlights,
                    indicators,
                    metrics: computeDescriptionImproverMetrics(description, improved, highlights, latencyMs),
                    error: null,
                };
            }

            return {
                status: "error",
                model: defaultModel,
                responseTimeMs: null,
                improved: "",
                highlights: [],
                indicators: [],
                metrics: null,
                error: settled.reason?.message || "Description improver request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                gemini: formatImprover(geminiSettled, process.env.GEMINI_MODEL || "gemini-3.5-flash"),
                groq: formatImprover(groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

// ─── Dual-Engine AI Feature 5: ActionIQ AI ───────────────────────────────────

function computeActionIQMetrics(items, latencyMs) {
    let quality = 5.5;
    if (items.length >= 2) quality += 1.5;
    const withReasons = items.filter((a) => a.reason && a.reason.length >= 15).length;
    if (items.length > 0) quality += (withReasons / items.length) * 2.0;
    const validPrios = items.filter((a) => ["Urgent", "High", "Medium", "Low"].includes(a.priority)).length;
    if (items.length > 0) quality += (validPrios / items.length) * 1.0;
    quality = Math.max(4.0, Math.min(10.0, Math.round(quality * 10) / 10));

    let clarity = 6.0;
    const goodTitles = items.filter((a) => a.title.length >= 5 && a.title.length <= 100).length;
    if (items.length > 0) clarity += (goodTitles / items.length) * 2.5;
    const hasDesc = items.filter((a) => a.description && a.description.length >= 15).length;
    if (items.length > 0) clarity += (hasDesc / items.length) * 1.5;
    clarity = Math.max(4.0, Math.min(10.0, Math.round(clarity * 10) / 10));

    return { speedMs: latencyMs, accuracy: quality, clarity };
}

/**
 * POST /api/ai/compare-actioniq
 * Extracts actionable next tasks & rationales ("why it matters") from meeting notes
 * OR analyzes the user's workspace tasks to recommend next practical actions.
 */
const compareActionIQ = async (req, res, next) => {
    try {
        const {
            notesText = "",
            tasks = [],
            mode = "notes",
            geminiApiKey,
            groqApiKey,
        } = req.body;

        const chosenMode = mode === "workspace" ? "workspace" : "notes";

        if (chosenMode === "notes" && !isNonEmptyString(notesText, 8000)) {
            return res.status(400).json({
                success: false,
                message: "Please provide meeting notes or conversation text (max 8000 characters).",
            });
        }

        if (chosenMode === "workspace" && !isValidTaskList(tasks)) {
            return res.status(400).json({
                success: false,
                message: "Please provide up to 50 workspace tasks for ActionIQ analysis.",
            });
        }

        const todayStr = new Date().toISOString().split("T")[0];

        const systemPrompt =
            chosenMode === "notes"
                ? `You are ActionIQ AI. Extract concrete, actionable next tasks from meeting notes or team conversations.
Return ONLY valid JSON:
{
  "summary": "<1-2 sentence overview of extracted action plan>",
  "actions": [
    {
      "title": "<concise action item title>",
      "description": "<specific context and deliverable>",
      "reason": "<1 concise sentence explaining why this action matters>",
      "assignee": "<name ONLY if explicitly mentioned in notes, otherwise null>",
      "deadline": "<YYYY-MM-DD or explicit timeframe if mentioned, otherwise null>",
      "priority": "Urgent" | "High" | "Medium" | "Low"
    }
  ]
}

Rules:
- Today's date is ${todayStr}.
- NEVER invent assignees or deadlines that are not explicitly mentioned; set them to null.
- Explain clearly in "reason" why each action matters.
- Extract 2 to 8 distinct action items. Return ONLY JSON.`
                : `You are ActionIQ AI, an intelligent execution coach.
Analyze the user's pending tasks and recommend 3 to 6 practical next actions (such as follow-ups, unblocking steps, prep subtasks, or risk mitigations) that can be converted into real tasks.

Return ONLY valid JSON:
{
  "summary": "<1-2 sentence strategic recommendation summary>",
  "actions": [
    {
      "title": "<practical next action title>",
      "description": "<concrete steps to take>",
      "reason": "<1 concise sentence explaining why this matters now>",
      "assignee": null,
      "deadline": "<YYYY-MM-DD suggested date on or after ${todayStr}>",
      "priority": "Urgent" | "High" | "Medium" | "Low"
    }
  ]
}
Return ONLY JSON.`;

        const userPrompt =
            chosenMode === "notes"
                ? `Meeting Notes / Conversation:\n\n${notesText.trim()}`
                : `User's Current Tasks:\n\n${tasks
                      .map((t, i) => `${i + 1}. ${buildTaskSummary(t)}`)
                      .join("\n")}\n\nSuggest practical next actions and explain why they matter.`;

        const [geminiSettled, groqSettled] = await Promise.allSettled([
            callGeminiJSONWithMeta(systemPrompt, userPrompt, geminiApiKey),
            callGroqJSONWithMeta(systemPrompt, userPrompt, groqApiKey, 25_000, 2048),
        ]);

        const allowedPriorities = ["Urgent", "High", "Medium", "Low"];
        const formatActionIQ = (provider, settled, defaultModel) => {
            if (settled.status === "fulfilled") {
                const { model, latencyMs, data } = settled.value;
                if (!data || !Array.isArray(data.actions)) {
                    return {
                        status: "error",
                        model,
                        responseTimeMs: latencyMs,
                        summary: "",
                        actions: [],
                        metrics: null,
                        error: "Model returned an unexpected ActionIQ format.",
                    };
                }

                const actions = data.actions
                    .filter((a) => a && typeof a.title === "string" && a.title.trim())
                    .slice(0, 10)
                    .map((a, idx) => ({
                        id: `${provider}-act-${Date.now()}-${idx}`,
                        title: a.title.trim().slice(0, 140),
                        description: typeof a.description === "string" ? a.description.trim().slice(0, 400) : "",
                        reason: typeof a.reason === "string" ? a.reason.trim().slice(0, 250) : "",
                        assignee: typeof a.assignee === "string" && a.assignee.trim() ? a.assignee.trim() : null,
                        deadline: typeof a.deadline === "string" && a.deadline.trim() ? a.deadline.trim() : null,
                        priority: allowedPriorities.includes(a.priority) ? a.priority : "Medium",
                        selected: true,
                    }));

                const summary = typeof data.summary === "string" ? data.summary.trim().slice(0, 500) : "";

                return {
                    status: "success",
                    model,
                    responseTimeMs: latencyMs,
                    summary,
                    actions,
                    metrics: computeActionIQMetrics(actions, latencyMs),
                    error: null,
                };
            }

            return {
                status: "error",
                model: defaultModel,
                responseTimeMs: null,
                summary: "",
                actions: [],
                metrics: null,
                error: settled.reason?.message || "ActionIQ request failed.",
            };
        };

        return res.status(200).json({
            success: true,
            data: {
                gemini: formatActionIQ("gemini", geminiSettled, process.env.GEMINI_MODEL || "gemini-3.5-flash"),
                groq: formatActionIQ("groq", groqSettled, process.env.GROQ_MODEL || "qwen/qwen3.8-27b"),
            },
        });
    } catch (err) {
        next(err);
    }
};

module.exports = {
    prioritizeTasks,
    getNextTask,
    comparePrioritize,
    compareNextTask,
    compareBreakdown,
    compareTaskSense,
    compareImproveDescription,
    compareActionIQ,
};
