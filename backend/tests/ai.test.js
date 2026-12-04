/**
 * ai.test.js — Backend tests for all three Groq AI endpoints
 *
 * Uses the same mocking pattern as the existing api.test.js:
 *  - Firebase Admin is fully mocked (no network calls)
 *  - groq-sdk is mocked so the Groq API key is never needed in CI
 *
 * Covers:
 *   POST /api/ai/prioritize — auth guard, validation, success, error paths
 *   POST /api/ai/next-task  — auth guard, validation, success, all-complete edge case
 *   POST /api/ai/breakdown  — auth guard, validation, success, error paths
 */

// ── Mock Firebase BEFORE any app code loads ──────────────────────────────────
jest.mock("firebase-admin/app", () => ({
    initializeApp: jest.fn(),
    cert: jest.fn((sa) => sa),
    getApps: jest.fn(() => [1]),
}));

const mockTimestamp = {
    now: jest.fn(() => ({ _seconds: 0, _nanoseconds: 0 })),
    fromDate: jest.fn((d) => ({ _seconds: Math.floor(d.getTime() / 1000), _nanoseconds: 0 })),
};

const mockDocRef = {
    get: jest.fn(),
    set: jest.fn(() => Promise.resolve()),
    update: jest.fn(() => Promise.resolve()),
    delete: jest.fn(() => Promise.resolve()),
};

const mockCollection = {
    add: jest.fn(),
    doc: jest.fn(() => mockDocRef),
    where: jest.fn(() => mockCollection),
    orderBy: jest.fn(() => mockCollection),
    get: jest.fn(),
};

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(() => ({
        collection: jest.fn(() => mockCollection),
    })),
    Timestamp: mockTimestamp,
}));

jest.mock("firebase-admin/auth", () => ({
    getAuth: jest.fn(() => ({
        verifyIdToken: jest.fn((token) => {
            if (token === "bad-token") return Promise.reject(new Error("Invalid token"));
            return Promise.resolve({ uid: "test-uid", email: "test@example.com", emailVerified: true });
        }),
        getUser: jest.fn(() => Promise.resolve({ email: "test@example.com" })),
    })),
}));

// ── Mock groq-sdk so we never need a real API key ────────────────────────────
const mockGroqCreate = jest.fn();
jest.mock("groq-sdk", () => {
    return jest.fn().mockImplementation(() => ({
        chat: {
            completions: {
                create: mockGroqCreate,
            },
        },
    }));
});

// ── Mock @google/generative-ai so we never need a real Gemini API key ────────
const mockGeminiGenerateContent = jest.fn();
jest.mock("@google/generative-ai", () => ({
    GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
        getGenerativeModel: jest.fn(() => ({
            generateContent: mockGeminiGenerateContent,
        })),
    })),
}));

// ── Load server AFTER all mocks are set ─────────────────────────────────────
process.env.NODE_ENV = "test";
process.env.GROQ_API_KEY = "test-groq-key";
process.env.GEMINI_API_KEY = "test-gemini-key";
require("dotenv").config();

const request = require("supertest");
const { db } = require("../config/db");
const app = require("../server");

const VALID_TOKEN = "valid-firebase-token";
const AUTH_HEADER = `Bearer ${VALID_TOKEN}`;

// Helper: build a minimal Groq mock response
function mockGroqResponse(contentObj) {
    mockGroqCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(contentObj) } }],
    });
}

// ── Test data ─────────────────────────────────────────────────────────────────

const sampleTasks = [
    {
        id: "task-1",
        title: "Fix critical production bug",
        description: "The login page crashes for 20% of users",
        dueDate: new Date(Date.now() - 86_400_000).toISOString(), // yesterday (overdue)
        priority: "High",
        status: "In Progress",
        category: "Development",
    },
    {
        id: "task-2",
        title: "Write weekly report",
        description: "Summarise progress for the team",
        dueDate: new Date(Date.now() + 3 * 86_400_000).toISOString(), // 3 days from now
        priority: "Medium",
        status: "To Do",
        category: "Operations",
    },
    {
        id: "task-3",
        title: "Research new UI libraries",
        description: "",
        dueDate: null,
        priority: "Low",
        status: "To Do",
        category: "Research",
    },
];

// ── POST /api/ai/prioritize ───────────────────────────────────────────────────

describe("AI Prioritize — POST /api/ai/prioritize", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("missing auth token → 401", async () => {
        const res = await request(app).post("/api/ai/prioritize").send({ tasks: sampleTasks });
        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
    });

    test("missing tasks body → 400", async () => {
        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({});
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
    });

    test("empty tasks array → 400", async () => {
        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: [] });
        expect(res.status).toBe(400);
    });

    test("task missing id → 400", async () => {
        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: [{ title: "No id here" }] });
        expect(res.status).toBe(400);
    });

    test("all tasks completed → 200 with empty recommendations", async () => {
        const completedTasks = sampleTasks.map((t) => ({ ...t, status: "Completed" }));
        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: completedTasks });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.recommendations).toHaveLength(0);
    });

    test("valid tasks → 200 with recommendations", async () => {
        mockGroqCreate.mockResolvedValueOnce({
            choices: [
                {
                    message: {
                        content: JSON.stringify({
                            recommendations: [
                                { id: "task-1", suggestedPriority: "High", suggestedOrder: 1, reason: "Overdue and critical" },
                                { id: "task-2", suggestedPriority: "Medium", suggestedOrder: 2, reason: "Due in 3 days" },
                                { id: "task-3", suggestedPriority: "Low", suggestedOrder: 3, reason: "No deadline" },
                            ],
                            summary: "Fix the production bug first as it is overdue.",
                        }),
                    },
                },
            ],
        });

        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(Array.isArray(res.body.data.recommendations)).toBe(true);
        expect(res.body.data.recommendations[0].id).toBe("task-1");
        expect(res.body.data.recommendations[0].suggestedPriority).toBe("High");
        expect(typeof res.body.data.summary).toBe("string");
    });

    test("Groq API rate-limit error → 503", async () => {
        const rateLimitErr = new Error("rate limit exceeded");
        rateLimitErr.status = 429;
        mockGroqCreate.mockRejectedValueOnce(rateLimitErr);

        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(503);
        expect(res.body.success).toBe(false);
    });

    test("Groq returns malformed JSON → 502", async () => {
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: "not json at all" } }],
        });

        const res = await request(app)
            .post("/api/ai/prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(502);
    });
});

// ── POST /api/ai/next-task ────────────────────────────────────────────────────

describe("AI Next Task — POST /api/ai/next-task", () => {
    beforeEach(() => jest.clearAllMocks());

    test("missing auth → 401", async () => {
        const res = await request(app).post("/api/ai/next-task").send({ tasks: sampleTasks });
        expect(res.status).toBe(401);
    });

    test("no tasks body → 400", async () => {
        const res = await request(app)
            .post("/api/ai/next-task")
            .set("Authorization", AUTH_HEADER)
            .send({});
        expect(res.status).toBe(400);
    });

    test("all tasks completed → 200 with null recommendation", async () => {
        const completedTasks = sampleTasks.map((t) => ({ ...t, status: "Completed" }));
        const res = await request(app)
            .post("/api/ai/next-task")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: completedTasks });
        expect(res.status).toBe(200);
        expect(res.body.data.recommendation).toBeNull();
    });

    test("valid tasks → 200 with recommendation", async () => {
        mockGroqCreate.mockResolvedValueOnce({
            choices: [
                {
                    message: {
                        content: JSON.stringify({
                            id: "task-1",
                            title: "Fix critical production bug",
                            reason: "This task is overdue and high priority, causing real user impact. Resolve it before anything else.",
                            urgencyScore: 9,
                        }),
                    },
                },
            ],
        });

        const res = await request(app)
            .post("/api/ai/next-task")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.recommendation.id).toBe("task-1");
        expect(res.body.data.recommendation.urgencyScore).toBeGreaterThanOrEqual(1);
        expect(res.body.data.recommendation.urgencyScore).toBeLessThanOrEqual(10);
    });

    test("Groq network error → 502", async () => {
        mockGroqCreate.mockRejectedValueOnce(new Error("Network failure"));

        const res = await request(app)
            .post("/api/ai/next-task")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(502);
        expect(res.body.success).toBe(false);
    });
});

// ── POST /api/ai/compare-next-task ────────────────────────────────────────────

describe("AI Compare Next Task — POST /api/ai/compare-next-task", () => {
    beforeEach(() => jest.clearAllMocks());

    const nextTaskPayload = {
        id: "task-1",
        title: "Fix critical production bug",
        reason: "This task is overdue and has High priority affecting 20% of users.",
        urgencyScore: 10,
    };

    test("missing auth token → 401", async () => {
        const res = await request(app)
            .post("/api/ai/compare-next-task")
            .send({ tasks: sampleTasks });
        expect(res.status).toBe(401);
    });

    test("both Gemini and Groq succeed → 200 with speed, accuracy, and clarity", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(nextTaskPayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(nextTaskPayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-next-task")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        const { gemini, groq } = res.body.data;

        expect(gemini.status).toBe("success");
        expect(gemini.recommendation.id).toBe("task-1");
        expect(typeof gemini.metrics.speedMs).toBe("number");
        expect(gemini.metrics.accuracy).toBeGreaterThan(0);
        expect(gemini.metrics.clarity).toBeGreaterThan(0);

        expect(groq.status).toBe("success");
        expect(groq.recommendation.id).toBe("task-1");
        expect(typeof groq.metrics.speedMs).toBe("number");
        expect(groq.metrics.accuracy).toBeGreaterThan(0);
        expect(groq.metrics.clarity).toBeGreaterThan(0);
    });

    test("independent error handling: Gemini fails while Groq succeeds → 200", async () => {
        mockGeminiGenerateContent.mockRejectedValueOnce(new Error("Gemini unavailable"));
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(nextTaskPayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-next-task")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(200);
        const { gemini, groq } = res.body.data;
        expect(gemini.status).toBe("error");
        expect(gemini.error).toContain("Gemini unavailable");
        expect(groq.status).toBe("success");
        expect(groq.recommendation.id).toBe("task-1");
    });
});

// ── POST /api/ai/compare-prioritize ───────────────────────────────────────────

describe("AI Compare Prioritize — POST /api/ai/compare-prioritize", () => {
    beforeEach(() => jest.clearAllMocks());

    const prioritizePayload = {
        recommendations: [
            { id: "task-1", suggestedPriority: "High", suggestedOrder: 1, reason: "Overdue production crash needs immediate attention." },
            { id: "task-2", suggestedPriority: "Medium", suggestedOrder: 2, reason: "Due in 3 days for team review." },
            { id: "task-3", suggestedPriority: "Low", suggestedOrder: 3, reason: "Exploratory research with no deadline." },
        ],
        summary: "Focus on the overdue production bug first before scheduled reporting and research.",
    };

    test("missing auth token → 401", async () => {
        const res = await request(app)
            .post("/api/ai/compare-prioritize")
            .send({ tasks: sampleTasks });
        expect(res.status).toBe(401);
    });

    test("both Gemini and Groq succeed → 200 with speed, accuracy, and clarity", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(prioritizePayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(prioritizePayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-prioritize")
            .set("Authorization", AUTH_HEADER)
            .send({ tasks: sampleTasks });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        const { gemini, groq } = res.body.data;

        expect(gemini.status).toBe("success");
        expect(gemini.recommendations).toHaveLength(3);
        expect(gemini.metrics.accuracy).toBeGreaterThan(0);
        expect(gemini.metrics.clarity).toBeGreaterThan(0);

        expect(groq.status).toBe("success");
        expect(groq.recommendations).toHaveLength(3);
        expect(groq.metrics.accuracy).toBeGreaterThan(0);
        expect(groq.metrics.clarity).toBeGreaterThan(0);
    });
});

// ── POST /api/ai/compare-breakdown ───────────────────────────────────────────

describe("AI Compare Breakdown — POST /api/ai/compare-breakdown", () => {
    beforeEach(() => jest.clearAllMocks());

    const breakdownPayload = {
        summary: "Divide v2 release into backend readiness, UI rollout, QA, and launch checks.",
        subtasks: [
            { order: 1, title: "Finalize API contract", notes: "Lock endpoints", estimatedMinutes: 45, suggestedPriority: "High", suggestedDueDate: "2026-06-10" },
            { order: 2, title: "Build UI form", notes: "Connect state", estimatedMinutes: 60, suggestedPriority: "High", suggestedDueDate: "2026-06-11" },
            { order: 3, title: "Run integration tests", notes: "Verify API and UI", estimatedMinutes: 40, suggestedPriority: "Medium", suggestedDueDate: "2026-06-12" },
            { order: 4, title: "Stage deploy & smoke test", notes: "Check logs", estimatedMinutes: 30, suggestedPriority: "Medium", suggestedDueDate: "2026-06-13" },
            { order: 5, title: "Production release", notes: "Notify stakeholders", estimatedMinutes: 25, suggestedPriority: "Low", suggestedDueDate: "2026-06-14" },
        ],
    };

    test("missing auth token → 401", async () => {
        const res = await request(app)
            .post("/api/ai/compare-breakdown")
            .send({ title: "Launch v2" });
        expect(res.status).toBe(401);
    });

    test("missing title → 400", async () => {
        const res = await request(app)
            .post("/api/ai/compare-breakdown")
            .set("Authorization", AUTH_HEADER)
            .send({ description: "No title" });
        expect(res.status).toBe(400);
    });

    test("both Gemini and Groq succeed → 200 with subtasks and independent error tolerance", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(breakdownPayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(breakdownPayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-breakdown")
            .set("Authorization", AUTH_HEADER)
            .send({ title: "Launch v2", description: "Ship full flow", complexity: "Moderate" });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.gemini.status).toBe("success");
        expect(res.body.data.gemini.subtasks).toHaveLength(5);
        expect(res.body.data.groq.status).toBe("success");
        expect(res.body.data.groq.subtasks).toHaveLength(5);

        // Independent failure test: Gemini fails while Groq succeeds
        mockGeminiGenerateContent.mockRejectedValueOnce(new Error("Gemini rate limit"));
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(breakdownPayload) } }],
        });

        const partialRes = await request(app)
            .post("/api/ai/compare-breakdown")
            .set("Authorization", AUTH_HEADER)
            .send({ title: "Launch v2" });

        expect(partialRes.status).toBe(200);
        expect(partialRes.body.data.gemini.status).toBe("error");
        expect(partialRes.body.data.gemini.error).toContain("Gemini rate limit");
        expect(partialRes.body.data.groq.status).toBe("success");
    });
});

// ── POST /api/ai/tasksense/compare ───────────────────────────────────────────

describe("AI Compare TaskSense — POST /api/ai/tasksense/compare", () => {
    beforeEach(() => jest.clearAllMocks());

    const tasksensePayload = {
        estimated_hours: { minimum: 4, maximum: 6 },
        difficulty: "Medium",
        effort: "Moderate",
        complexity: "Intermediate",
        required_skills: ["React", "Express", "Firestore"],
        required_resources: ["Test staging env"],
        recommendations: ["Add optimistic concurrency check", "Write integration tests"],
        risk_warnings: ["Tight deadline with 1 overdue task"],
        workload_insights: "Fits well if scheduled before Thursday.",
        explanation: "Includes frontend wiring and Firestore rules validation.",
        assumptions: ["Firebase project is already configured"],
    };

    test("missing auth token → 401 and empty description → 400", async () => {
        const unauth = await request(app).post("/api/ai/tasksense/compare").send({ taskDescription: "Test" });
        expect(unauth.status).toBe(401);

        const bad = await request(app)
            .post("/api/ai/tasksense/compare")
            .set("Authorization", AUTH_HEADER)
            .send({ taskDescription: "" });
        expect(bad.status).toBe(400);
    });

    test("both providers return valid TaskSense comparison → 200", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(tasksensePayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(tasksensePayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/tasksense/compare")
            .set("Authorization", AUTH_HEADER)
            .send({
                taskDescription: "Implement real-time notification sync",
                experienceLevel: "Intermediate",
                taskContext: { pendingCount: 3, overdueCount: 1, completedCount: 5 },
            });

        expect(res.status).toBe(200);
        expect(res.body.data.gemini.success).toBe(true);
        expect(res.body.data.gemini.data.estimated_hours).toEqual({ minimum: 4, maximum: 6 });
        expect(res.body.data.groq.success).toBe(true);
        expect(res.body.data.groq.data.risk_warnings.length).toBeGreaterThan(0);
    });
});

// ── POST /api/ai/compare-improve-description ─────────────────────────────────

describe("AI Compare Description Improver — POST /api/ai/compare-improve-description", () => {
    beforeEach(() => jest.clearAllMocks());

    const improverPayload = {
        improved: "Investigate intermittent session timeout after JWT refresh and add automated regression tests.",
        highlights: ["Clarified root symptom", "Added measurable acceptance step"],
        indicators: [
            { category: "Grammar", scoreBefore: 5, scoreAfter: 9, note: "Fixed punctuation and flow" },
            { category: "Clarity", scoreBefore: 4, scoreAfter: 9, note: "Specified exact failure scenario" },
            { category: "Professional tone", scoreBefore: 5, scoreAfter: 9, note: "Concise engineering phrasing" },
            { category: "Sentence structure", scoreBefore: 4, scoreAfter: 9, note: "Single clear imperative sentence" },
            { category: "Actionability", scoreBefore: 4, scoreAfter: 9, note: "Includes verification step" },
        ],
    };

    test("improves description across both providers → 200", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(improverPayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(improverPayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-improve-description")
            .set("Authorization", AUTH_HEADER)
            .send({ description: "fix login kickout bug check token", focus: "actionable" });

        expect(res.status).toBe(200);
        expect(res.body.data.gemini.status).toBe("success");
        expect(res.body.data.gemini.improved).toContain("regression tests");
        expect(res.body.data.groq.status).toBe("success");
        expect(res.body.data.groq.indicators).toHaveLength(5);
    });
});

// ── POST /api/ai/compare-actioniq ────────────────────────────────────────────

describe("AI Compare ActionIQ — POST /api/ai/compare-actioniq", () => {
    beforeEach(() => jest.clearAllMocks());

    const actionPayload = {
        summary: "Extracted 2 concrete next actions.",
        actions: [
            {
                title: "Verify SMTP TLS credentials",
                description: "Send a test email via POST /api/shares/test-email.",
                reason: "Unblocks reliable team invitation emails.",
                assignee: "Omkar",
                deadline: "2026-06-12",
                priority: "High",
            },
            {
                title: "Review overdue bug triage",
                description: "Assign priority fixes before sprint demo.",
                reason: "Prevents release slip.",
                assignee: null,
                deadline: null,
                priority: "Urgent",
            },
        ],
    };

    test("supports notes mode and workspace mode → 200", async () => {
        mockGeminiGenerateContent.mockResolvedValueOnce({
            response: { text: () => JSON.stringify(actionPayload) },
        });
        mockGroqCreate.mockResolvedValueOnce({
            choices: [{ message: { content: JSON.stringify(actionPayload) } }],
        });

        const res = await request(app)
            .post("/api/ai/compare-actioniq")
            .set("Authorization", AUTH_HEADER)
            .send({ mode: "notes", notesText: "Omkar should verify SMTP TLS by Friday." });

        expect(res.status).toBe(200);
        expect(res.body.data.gemini.status).toBe("success");
        expect(res.body.data.gemini.actions).toHaveLength(2);
        expect(res.body.data.groq.status).toBe("success");
        expect(res.body.data.groq.actions[0].reason).toContain("invitation");
    });
});
