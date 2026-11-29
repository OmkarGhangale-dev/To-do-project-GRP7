/**
 * TaskFlow AI Task Breakdown & Subtask API Tests
 */

jest.mock("firebase-admin/app", () => ({
    initializeApp: jest.fn(),
    cert: jest.fn((sa) => sa),
    getApps: jest.fn(() => [1])
}));

const mockTimestamp = {
    now: jest.fn(() => ({ _seconds: 1000, _nanoseconds: 0 })),
    fromDate: jest.fn((d) => ({ _seconds: Math.floor(d.getTime() / 1000), _nanoseconds: 0 }))
};

// In-memory store backing mocked Firestore for realistic subtask & task isolation testing
const mockMem = { tasks: {}, subtasks: {} };

function mockMakeDocSnapshot(id, record) {
    return {
        exists: Boolean(record),
        id,
        data: () => (record ? { ...record } : undefined)
    };
}

function mockBuildQuery(colName, filters = []) {
    return {
        where: jest.fn((field, op, value) => mockBuildQuery(colName, [...filters, { field, op, value }])),
        orderBy: jest.fn(() => mockBuildQuery(colName, filters)),
        limit: jest.fn(() => mockBuildQuery(colName, filters)),
        get: jest.fn(async () => {
            const entries = Object.entries(mockMem[colName] || {}).filter(([, rec]) =>
                filters.every((f) => (f.op === "==" ? rec[f.field] === f.value : true))
            );
            const docs = entries.map(([id, rec]) => mockMakeDocSnapshot(id, rec));
            return {
                empty: docs.length === 0,
                size: docs.length,
                docs,
                forEach: (cb) => docs.forEach(cb)
            };
        })
    };
}

let mockSeq = 1;
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(() => ({
        collection: jest.fn((name) => ({
            doc: jest.fn((id) => ({
                id,
                get: jest.fn(async () => mockMakeDocSnapshot(id, mockMem[name]?.[id])),
                set: jest.fn(async (data) => {
                    if (!mockMem[name]) mockMem[name] = {};
                    mockMem[name][id] = { ...data };
                }),
                update: jest.fn(async (data) => {
                    if (!mockMem[name]?.[id]) throw new Error("Not found");
                    mockMem[name][id] = { ...mockMem[name][id], ...data };
                }),
                delete: jest.fn(async () => {
                    if (mockMem[name]) delete mockMem[name][id];
                })
            })),
            add: jest.fn(async (data) => {
                if (!mockMem[name]) mockMem[name] = {};
                const id = `${name}-${mockSeq++}`;
                mockMem[name][id] = { ...data };
                return { id };
            }),
            where: jest.fn((field, op, value) => mockBuildQuery(name, [{ field, op, value }])),
            get: jest.fn(async () => mockBuildQuery(name, []).get())
        }))
    })),
    Timestamp: mockTimestamp
}));

jest.mock("firebase-admin/auth", () => ({
    getAuth: jest.fn(() => ({
        verifyIdToken: jest.fn(async (token) => {
            if (token === "user-a-token") return { uid: "uid-user-a", email: "a@example.com", email_verified: true };
            if (token === "user-b-token") return { uid: "uid-user-b", email: "b@example.com", email_verified: true };
            throw new Error("Invalid token");
        })
    }))
}));

const express = require("express");
const cors = require("cors");
const request = require("supertest");

const taskRoutes = require("../routes/taskRoutes");
const aiRoutes = require("../routes/aiRoutes");
const errorHandler = require("../middlewares/errorHandler");
const aiService = require("../services/aiService");

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/tasks", taskRoutes);
app.use("/api/ai", aiRoutes);
app.use(errorHandler);

const authA = { Authorization: "Bearer user-a-token" };
const authB = { Authorization: "Bearer user-b-token" };

describe("AI Task Breakdown & Subtasks API", () => {
    const origFetch = global.fetch;

    beforeEach(() => {
        mockMem.tasks = {
            "task-a1": { userId: "uid-user-a", title: "Prepare for semester examinations", status: "Pending", priority: "High" },
            "task-b1": { userId: "uid-user-b", title: "Private User B Task", status: "Pending", priority: "Medium" }
        };
        mockMem.subtasks = {};
        mockSeq = 1;
        process.env.GEMINI_API_KEY = "test-secret-gemini-key-should-never-leak";
        process.env.GROQ_API_KEY = "test-secret-groq-key-should-never-leak";
    });

    afterEach(() => {
        global.fetch = origFetch;
        jest.restoreAllMocks();
    });

    test("POST /api/ai/breakdown-task — missing auth returns 401", async () => {
        const res = await request(app).post("/api/ai/breakdown-task").send({ title: "Prepare for semester examinations" });
        expect(res.statusCode).toBe(401);
        expect(res.body.success).toBe(false);
    });

    test("POST /api/ai/breakdown-task — empty or short title returns 400", async () => {
        const res1 = await request(app).post("/api/ai/breakdown-task").set(authA).send({ title: "   " });
        expect(res1.statusCode).toBe(400);
        expect(res1.body.success).toBe(false);

        const res2 = await request(app).post("/api/ai/breakdown-task").set(authA).send({ title: "Hi" });
        expect(res2.statusCode).toBe(400);
    });

    test("POST /api/ai/breakdown-task — sends identical prompt to Gemini and GroqCloud and returns measured times", async () => {
        const capturedPrompts = [];

        global.fetch = jest.fn(async (url, init) => {
            const body = JSON.parse(init.body);
            if (url.includes("generativelanguage.googleapis.com")) {
                capturedPrompts.push({ provider: "gemini", text: body.contents[0].parts[0].text });
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        candidates: [{
                            content: {
                                parts: [{
                                    text: JSON.stringify({
                                        subtasks: [
                                            "1. Collect syllabus and textbooks",
                                            "2. Create daily study schedule",
                                            "3. Revise core chapters",
                                            "4. Solve past exam papers",
                                            "5. Take timed mock tests"
                                        ]
                                    })
                                }]
                            }
                        }]
                    })
                };
            }
            if (url.includes("api.groq.com")) {
                capturedPrompts.push({ provider: "groq", text: body.messages[0].content });
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        choices: [{
                            message: {
                                content: JSON.stringify({
                                    subtasks: [
                                        "Gather course materials",
                                        "Identify high-weightage topics",
                                        "Build study timetable",
                                        "Practice previous papers",
                                        "Review weak subjects",
                                        "Rest before exam day"
                                    ]
                                })
                            }
                        }]
                    })
                };
            }
            throw new Error("Unexpected URL");
        });

        const res = await request(app)
            .post("/api/ai/breakdown-task")
            .set(authA)
            .send({ title: "Prepare for semester examinations", description: "5 engineering subjects" });

        expect(res.statusCode).toBe(200);
        expect(res.body.success).toBe(true);
        expect(capturedPrompts).toHaveLength(2);
        expect(capturedPrompts[0].text).toBe(capturedPrompts[1].text);

        expect(res.body.gemini.provider).toBe("Google Gemini");
        expect(res.body.gemini.success).toBe(true);
        expect(res.body.gemini.subtaskCount).toBe(5);
        expect(res.body.gemini.subtasks[0]).toBe("Collect syllabus and textbooks");
        expect(typeof res.body.gemini.responseTimeSeconds).toBe("number");

        expect(res.body.groq.provider).toBe("GroqCloud");
        expect(res.body.groq.success).toBe(true);
        expect(res.body.groq.subtaskCount).toBe(6);
        expect(typeof res.body.groq.responseTimeSeconds).toBe("number");
    });

    test("POST /api/ai/breakdown-task — graceful handling when one provider hits 429 rate limit without exposing API keys", async () => {
        global.fetch = jest.fn(async (url) => {
            if (url.includes("generativelanguage.googleapis.com")) {
                return {
                    ok: false,
                    status: 429,
                    json: async () => ({ error: { message: "Quota exceeded for key test-secret-gemini-key-should-never-leak" } })
                };
            }
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    choices: [{
                        message: {
                            content: JSON.stringify({
                                subtasks: ["Step 1", "Step 2", "Step 3", "Step 4", "Step 5"]
                            })
                        }
                    }]
                })
            };
        });

        const res = await request(app)
            .post("/api/ai/breakdown-task")
            .set(authA)
            .send({ title: "Build a portfolio website" });

        expect(res.statusCode).toBe(200);
        expect(res.body.gemini.success).toBe(false);
        expect(res.body.gemini.error).toMatch(/rate limit|quota/i);
        expect(JSON.stringify(res.body)).not.toContain("test-secret-gemini-key-should-never-leak");
        expect(JSON.stringify(res.body)).not.toContain("test-secret-groq-key-should-never-leak");
        expect(res.body.groq.success).toBe(true);
        expect(res.body.groq.subtaskCount).toBe(5);
    });

    test("Subtasks CRUD — authorization, empty/duplicate prevention, completion progress, edit & delete", async () => {
        // Unauthorized user B cannot read or add subtasks to User A's task
        const unauthGet = await request(app).get("/api/tasks/task-a1/subtasks").set(authB);
        expect(unauthGet.statusCode).toBe(404);

        const unauthPost = await request(app)
            .post("/api/tasks/task-a1/subtasks")
            .set(authB)
            .send({ title: "Injected subtask" });
        expect(unauthPost.statusCode).toBe(404);

        // Empty subtask rejected
        const emptyRes = await request(app)
            .post("/api/tasks/task-a1/subtasks")
            .set(authA)
            .send({ title: "   " });
        expect(emptyRes.statusCode).toBe(400);

        // Bulk save with duplicate in payload skips duplicates cleanly
        const bulkRes = await request(app)
            .post("/api/tasks/task-a1/subtasks")
            .set(authA)
            .send({
                subtasks: [
                    { title: "Collect syllabus", aiProvider: "GroqCloud", aiModel: "openai/gpt-oss-20b" },
                    { title: "collect syllabus", aiProvider: "GroqCloud", aiModel: "openai/gpt-oss-20b" },
                    { title: "Solve past papers", aiProvider: "GroqCloud", aiModel: "openai/gpt-oss-20b" }
                ]
            });

        expect(bulkRes.statusCode).toBe(201);
        expect(bulkRes.body.count).toBe(2);
        expect(bulkRes.body.skippedDuplicates).toBe(1);
        expect(bulkRes.body.progress).toBe(0);

        const subId1 = bulkRes.body.allSubtasks[0].id;
        const subId2 = bulkRes.body.allSubtasks[1].id;

        // Duplicate single save returns 409
        const dupRes = await request(app)
            .post("/api/tasks/task-a1/subtasks")
            .set(authA)
            .send({ title: "Collect syllabus" });
        expect(dupRes.statusCode).toBe(409);

        // Toggle 1st completion -> progress becomes 50%, parent moves to In Progress
        const toggleRes = await request(app)
            .put(`/api/tasks/task-a1/subtasks/${subId1}`)
            .set(authA)
            .send({ completed: true });
        expect(toggleRes.statusCode).toBe(200);
        expect(toggleRes.body.completedCount).toBe(1);
        expect(toggleRes.body.progress).toBe(50);
        expect(toggleRes.body.parentStatus).toBe("In Progress");

        // Toggle 2nd completion -> all subtasks done, parent automatically becomes Completed!
        const toggleAllRes = await request(app)
            .put(`/api/tasks/task-a1/subtasks/${subId2}`)
            .set(authA)
            .send({ completed: true });
        expect(toggleAllRes.statusCode).toBe(200);
        expect(toggleAllRes.body.progress).toBe(100);
        expect(toggleAllRes.body.parentStatus).toBe("Completed");
        expect(mockMem.tasks["task-a1"].status).toBe("Completed");

        // Rename subtask -> 200
        const editRes = await request(app)
            .put(`/api/tasks/task-a1/subtasks/${subId1}`)
            .set(authA)
            .send({ title: "Collect updated syllabus" });
        expect(editRes.statusCode).toBe(200);
        expect(editRes.body.data.title).toBe("Collect updated syllabus");

        // User B cannot edit or delete User A's subtask
        const unauthEdit = await request(app)
            .put(`/api/tasks/task-a1/subtasks/${subId1}`)
            .set(authB)
            .send({ completed: false });
        expect(unauthEdit.statusCode).toBe(404);

        // Delete subtask -> count drops to 1
        const delRes = await request(app)
            .delete(`/api/tasks/task-a1/subtasks/${subId1}`)
            .set(authA);
        expect(delRes.statusCode).toBe(200);
        expect(delRes.body.count).toBe(1);
    });
});
