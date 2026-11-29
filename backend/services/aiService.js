const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite-preview";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const DEFAULT_TIMEOUT_MS = 20000;

/**
 * Strip unsafe control characters and collapse excessive whitespace without altering meaning.
 */
function sanitizeText(value, maxLen = 200) {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001F\u007F]/g, " ")
        .replace(/[<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxLen);
}

/**
 * Build identical prompt instructions and task payload for both Gemini and GroqCloud
 * to guarantee an apples-to-apples speed, accuracy, and clarity comparison.
 */
function buildBreakdownPrompt(taskTitle, taskDescription = "") {
    const cleanTitle = sanitizeText(taskTitle, 200);
    const cleanDesc = sanitizeText(taskDescription, 2000);

    return [
        "You are an expert productivity assistant for a task management application.",
        "Break down the following task into 5 to 8 clear, logical, actionable subtasks in sequential order.",
        "Keep each subtask concise (5 to 18 words), starting with an action verb, and directly relevant to completing the main task.",
        'Respond strictly with valid JSON matching this exact structure: { "subtasks": ["Subtask 1", "Subtask 2", "..."] }',
        "Do not include markdown formatting, numbering prefixes inside the strings, commentary, or extra keys.",
        "",
        `Main Task Title: ${cleanTitle}`,
        cleanDesc ? `Task Description / Context: ${cleanDesc}` : "Task Description / Context: None provided"
    ].join("\n");
}

/**
 * Parse and validate structured JSON subtask output from an AI provider.
 */
function parseAndValidateSubtasks(rawText) {
    if (typeof rawText !== "string" || !rawText.trim()) {
        throw new Error("Empty response from AI provider.");
    }

    let jsonText = rawText.trim();
    // Strip markdown code fences if a provider wrapped JSON
    const fenceMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch) {
        jsonText = fenceMatch[1].trim();
    } else {
        const firstBrace = jsonText.indexOf("{");
        const lastBrace = jsonText.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            jsonText = jsonText.slice(firstBrace, lastBrace + 1);
        }
    }

    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch {
        throw new Error("AI response was not valid JSON.");
    }

    const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.subtasks)
            ? parsed.subtasks
            : null;

    if (!list) {
        throw new Error("AI response JSON did not include a subtasks array.");
    }

    const seen = new Set();
    const cleaned = [];

    for (const item of list) {
        const rawStr = typeof item === "string" ? item : item?.title || item?.step || "";
        const normalized = sanitizeText(
            rawStr.replace(/^\s*(?:\d+[\.\)\-:]\s*|[-*•]\s*)/, ""),
            200
        );
        if (normalized.length < 3) continue;
        const key = normalized.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleaned.push(normalized);
        if (cleaned.length >= 8) break;
    }

    if (cleaned.length === 0) {
        throw new Error("AI returned zero valid subtasks.");
    }

    return cleaned;
}

/**
 * Map provider errors/HTTP statuses to safe, informative user messages without leaking secrets.
 */
function formatSafeProviderError(providerLabel, status, providerMessage, err) {
    if (err?.name === "AbortError") {
        return `${providerLabel} request timed out. Please try again.`;
    }
    if (status === 401 || status === 403) {
        return `${providerLabel} API key is invalid or unauthorized.`;
    }
    if (status === 429) {
        return `${providerLabel} rate limit or free-tier quota reached. Please wait a moment and retry.`;
    }
    if (status === 404) {
        return `${providerLabel} configured model is unavailable or unsupported.`;
    }
    if (status === 503 || status === 502 || status === 504 || status === 500) {
        return `${providerLabel} service is temporarily unavailable. Please try again shortly.`;
    }
    if (status && status >= 400) {
        return `${providerLabel} rejected the request (status ${status}).`;
    }
    if (err && /fetch|network|ENOTFOUND|ECONNREFUSED|EAI_AGAIN/i.test(err.message || "")) {
        return `Network error communicating with ${providerLabel}.`;
    }
    if (err && /JSON|subtasks|Empty response/i.test(err.message || "")) {
        return `${providerLabel} returned an invalid response structure.`;
    }
    if (providerMessage && /quota|rate/i.test(providerMessage)) {
        return `${providerLabel} quota exceeded. Please try again later.`;
    }
    return `${providerLabel} is temporarily unavailable.`;
}

function measureSeconds(startNs) {
    const elapsedNs = process.hrtime.bigint() - startNs;
    return Number((Number(elapsedNs) / 1e9).toFixed(3));
}

async function callGemini(prompt) {
    const provider = "Google Gemini";
    const model = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    const timeoutMs = Number(process.env.AI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

    if (!apiKey || apiKey === "your_gemini_api_key_here") {
        return {
            provider,
            model,
            success: false,
            responseTimeSeconds: 0,
            subtasks: [],
            subtaskCount: 0,
            error: "Google Gemini API key is missing in server configuration."
        };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startNs = process.hrtime.bigint();
    let httpStatus = 0;

    try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    responseMimeType: "application/json",
                    temperature: 0.3
                }
            }),
            signal: controller.signal
        });

        httpStatus = response.status;
        const data = await response.json().catch(() => ({}));
        const elapsed = measureSeconds(startNs);

        if (!response.ok) {
            return {
                provider,
                model,
                success: false,
                responseTimeSeconds: elapsed,
                subtasks: [],
                subtaskCount: 0,
                error: formatSafeProviderError(provider, response.status, data?.error?.message)
            };
        }

        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const subtasks = parseAndValidateSubtasks(rawText);

        return {
            provider,
            model,
            success: true,
            responseTimeSeconds: elapsed,
            subtasks,
            subtaskCount: subtasks.length,
            error: null
        };
    } catch (err) {
        const elapsed = measureSeconds(startNs);
        return {
            provider,
            model,
            success: false,
            responseTimeSeconds: elapsed,
            subtasks: [],
            subtaskCount: 0,
            error: formatSafeProviderError(provider, httpStatus, null, err)
        };
    } finally {
        clearTimeout(timer);
    }
}

async function callGroqCloud(prompt) {
    const provider = "GroqCloud";
    const model = (process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();
    const apiKey = (process.env.GROQ_API_KEY || "").trim();
    const timeoutMs = Number(process.env.AI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

    if (!apiKey || apiKey === "your_groqcloud_api_key_here") {
        return {
            provider,
            model,
            success: false,
            responseTimeSeconds: 0,
            subtasks: [],
            subtaskCount: 0,
            error: "GroqCloud API key is missing in server configuration."
        };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startNs = process.hrtime.bigint();
    let httpStatus = 0;

    try {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model,
                messages: [{ role: "user", content: prompt }],
                response_format: { type: "json_object" },
                temperature: 0.3
            }),
            signal: controller.signal
        });

        httpStatus = response.status;
        const data = await response.json().catch(() => ({}));
        const elapsed = measureSeconds(startNs);

        if (!response.ok) {
            return {
                provider,
                model,
                success: false,
                responseTimeSeconds: elapsed,
                subtasks: [],
                subtaskCount: 0,
                error: formatSafeProviderError(provider, response.status, data?.error?.message)
            };
        }

        const rawText = data?.choices?.[0]?.message?.content || "";
        const subtasks = parseAndValidateSubtasks(rawText);

        return {
            provider,
            model,
            success: true,
            responseTimeSeconds: elapsed,
            subtasks,
            subtaskCount: subtasks.length,
            error: null
        };
    } catch (err) {
        const elapsed = measureSeconds(startNs);
        return {
            provider,
            model,
            success: false,
            responseTimeSeconds: elapsed,
            subtasks: [],
            subtaskCount: 0,
            error: formatSafeProviderError(provider, httpStatus, null, err)
        };
    } finally {
        clearTimeout(timer);
    }
}

async function breakdownTaskWithBothProviders(taskTitle, taskDescription = "") {
    const cleanTitle = sanitizeText(taskTitle, 200);
    const cleanDescription = sanitizeText(taskDescription, 2000);
    const prompt = buildBreakdownPrompt(cleanTitle, cleanDescription);

    const [geminiResult, groqResult] = await Promise.all([
        callGemini(prompt),
        callGroqCloud(prompt)
    ]);

    return {
        taskTitle: cleanTitle,
        taskDescription: cleanDescription,
        promptUsed: prompt,
        gemini: geminiResult,
        groq: groqResult
    };
}

module.exports = {
    sanitizeText,
    buildBreakdownPrompt,
    parseAndValidateSubtasks,
    callGemini,
    callGroqCloud,
    breakdownTaskWithBothProviders
};
