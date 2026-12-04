/**
 * TaskFlow Email-Based Task Sharing, Collaboration, Permissions & Conflict Tests
 */

jest.mock("firebase-admin/app", () => ({
    initializeApp: jest.fn(),
    cert: jest.fn((sa) => sa),
    getApps: jest.fn(() => [1]),
}));

const mockTimestamp = {
    now: jest.fn(() => ({ _seconds: 1700000000, _nanoseconds: 0 })),
    fromDate: jest.fn((d) => ({ _seconds: Math.floor(d.getTime() / 1000), _nanoseconds: 0 })),
};

// In-memory mock collections keyed by collection name
const mockDocs = {
    users: new Map(),
    tasks: new Map(),
    taskInvitations: new Map(),
    notifications: new Map(),
    categories: new Map(),
};

let autoIdCounter = 1;

function mockMakeCollectionApi(name) {
    const store = mockDocs[name] || (mockDocs[name] = new Map());
    const applyFilters = (filters) => {
        const docs = [];
        for (const [id, data] of store.entries()) {
            let match = true;
            for (const f of filters) {
                const val = data[f.field];
                if (f.op === "==") {
                    if (val !== f.value) match = false;
                } else if (f.op === "array-contains") {
                    if (!Array.isArray(val) || !val.includes(f.value)) match = false;
                }
            }
            if (match) {
                docs.push({
                    id,
                    data: () => ({ ...data }),
                    ref: makeDocRef(name, id),
                });
            }
        }
        return docs;
    };

    const makeQuery = (filters = []) => ({
        where: jest.fn((field, op, value) => makeQuery([...filters, { field, op, value }])),
        limit: jest.fn(() => makeQuery(filters)),
        get: jest.fn(async () => {
            const docs = applyFilters(filters);
            return { empty: docs.length === 0, docs };
        }),
    });

    const makeDocRef = (colName, id) => ({
        get: jest.fn(async () => {
            const col = mockDocs[colName];
            const data = col.get(id);
            return {
                exists: Boolean(data),
                id,
                data: () => (data ? { ...data } : undefined),
            };
        }),
        set: jest.fn(async (data) => {
            mockDocs[colName].set(id, { ...data });
        }),
        update: jest.fn(async (updates) => {
            const existing = mockDocs[colName].get(id);
            if (!existing) throw new Error("Not found");
            mockDocs[colName].set(id, { ...existing, ...updates });
        }),
        delete: jest.fn(async () => {
            mockDocs[colName].delete(id);
        }),
    });

    return {
        add: jest.fn(async (data) => {
            const id = `${name}-${autoIdCounter++}`;
            store.set(id, { ...data });
            return { id };
        }),
        doc: jest.fn((id) => makeDocRef(name, id)),
        where: jest.fn((field, op, value) => makeQuery([{ field, op, value }])),
        get: jest.fn(async () => {
            const docs = applyFilters([]);
            return { empty: docs.length === 0, docs };
        }),
    };
}

jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(() => ({
        collection: jest.fn((name) => mockMakeCollectionApi(name)),
    })),
    Timestamp: mockTimestamp,
}));

const mockTokens = {
    "owner-token": { uid: "owner-uid", email: "owner@example.com", email_verified: true },
    "collab-token": { uid: "collab-uid", email: "collab@example.com", email_verified: true },
    "stranger-token": { uid: "stranger-uid", email: "stranger@example.com", email_verified: true },
};

jest.mock("firebase-admin/auth", () => ({
    getAuth: jest.fn(() => ({
        verifyIdToken: jest.fn(async (token) => {
            if (mockTokens[token]) return mockTokens[token];
            throw new Error("Invalid token");
        }),
        getUserByEmail: jest.fn(async (email) => {
            if (email === "authonly@example.com") {
                return { uid: "authonly-uid", email: "authonly@example.com", displayName: "Auth Only" };
            }
            const err = new Error("User not found");
            err.code = "auth/user-not-found";
            throw err;
        }),
    })),
}));

const express = require("express");
const cors = require("cors");
require("dotenv").config();
const request = require("supertest");

const taskRoutes = require("../routes/taskRoutes");
const shareRoutes = require("../routes/shareRoutes");
const errorHandler = require("../middlewares/errorHandler");

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/tasks", taskRoutes);
app.use("/api/shares", shareRoutes);
app.use(errorHandler);

const ownerAuth = { Authorization: "Bearer owner-token" };
const collabAuth = { Authorization: "Bearer collab-token" };
const strangerAuth = { Authorization: "Bearer stranger-token" };

beforeEach(() => {
    mockDocs.users.clear();
    mockDocs.tasks.clear();
    mockDocs.taskInvitations.clear();
    mockDocs.notifications.clear();
    autoIdCounter = 1;

    mockDocs.users.set("owner-uid", {
        name: "Owner Alice",
        email: "owner@example.com",
        role: "user",
        department: "Engineering",
    });
    mockDocs.users.set("collab-uid", {
        name: "Collab Bob",
        email: "collab@example.com",
        role: "user",
        department: "Design",
    });
    mockDocs.tasks.set("task-1", {
        userId: "owner-uid",
        ownerId: "owner-uid",
        ownerName: "Owner Alice",
        ownerEmail: "owner@example.com",
        title: "Shared Sprint Planning",
        description: "Coordinate deliverables",
        priority: "High",
        status: "Pending",
        collaboratorIds: [],
        collaboratorPermissions: {},
        sharedWith: [],
        version: 1,
        activity: [],
        createdAt: { _seconds: 1700000000 },
    });
});

describe("Sharing Auth Guard", () => {
    test("GET /api/shares/lookup without token → 401", async () => {
        const res = await request(app).get("/api/shares/lookup?email=collab@example.com");
        expect(res.statusCode).toBe(401);
    });
});

describe("Registered User Email Lookup — GET /api/shares/lookup", () => {
    test("invalid email format → 400", async () => {
        const res = await request(app).get("/api/shares/lookup?email=not-an-email").set(ownerAuth);
        expect(res.statusCode).toBe(400);
    });

    test("self-lookup → 400", async () => {
        const res = await request(app).get("/api/shares/lookup?email=owner@example.com").set(ownerAuth);
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toMatch(/yourself/i);
    });

    test("registered Firestore user found → 200", async () => {
        const res = await request(app).get("/api/shares/lookup?email=collab@example.com").set(ownerAuth);
        expect(res.statusCode).toBe(200);
        expect(res.body.data.id).toBe("collab-uid");
        expect(res.body.data.email).toBe("collab@example.com");
    });

    test("unregistered email → 404", async () => {
        const res = await request(app).get("/api/shares/lookup?email=ghost@example.com").set(ownerAuth);
        expect(res.statusCode).toBe(404);
    });

    test("Firebase Auth fallback resolves user without Firestore profile → 200", async () => {
        const res = await request(app).get("/api/shares/lookup?email=authonly@example.com").set(ownerAuth);
        expect(res.statusCode).toBe(200);
        expect(res.body.data.id).toBe("authonly-uid");
    });
});

describe("Email-Based Task Invitations & Lifecycle", () => {
    test("non-owner cannot invite → 403", async () => {
        const res = await request(app)
            .post("/api/shares/invite")
            .set(strangerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });
        expect(res.statusCode).toBe(403);
    });

    test("self-invitation rejected → 400", async () => {
        const res = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "owner@example.com", permission: "edit" });
        expect(res.statusCode).toBe(400);
    });

    test("unregistered recipient rejected → 404", async () => {
        const res = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "unknown@example.com", permission: "edit" });
        expect(res.statusCode).toBe(404);
    });

    test("valid invitation creates pending invite & notification → 201", async () => {
        const res = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });

        expect(res.statusCode).toBe(201);
        expect(res.body.data.status).toBe("pending");
        expect(res.body.data.permission).toBe("edit");
        expect(mockDocs.notifications.size).toBe(1);
    });

    test("duplicate pending invitation rejected → 409", async () => {
        await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });

        const dup = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "view" });
        expect(dup.statusCode).toBe(409);
    });

    test("unauthorized third party cannot accept another user's invitation → 403", async () => {
        const invRes = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });

        const invId = invRes.body.data.id;
        const res = await request(app)
            .post(`/api/shares/invitations/${invId}/accept`)
            .set(strangerAuth);
        expect(res.statusCode).toBe(403);
    });

    test("accepting invitation adds collaborator to task and allows task fetch → 200", async () => {
        const invRes = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });

        const invId = invRes.body.data.id;
        const acceptRes = await request(app)
            .post(`/api/shares/invitations/${invId}/accept`)
            .set(collabAuth);

        expect(acceptRes.statusCode).toBe(200);
        expect(acceptRes.body.data.invitation.status).toBe("accepted");
        expect(acceptRes.body.data.task.collaboratorIds).toContain("collab-uid");

        // Collaborator now sees the shared task in GET /api/tasks
        const tasksRes = await request(app).get("/api/tasks").set(collabAuth);
        expect(tasksRes.statusCode).toBe(200);
        expect(tasksRes.body.data.some((t) => t.id === "task-1")).toBe(true);

        // Owner cannot re-invite already-existing collaborator → 409
        const reInvite = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "view" });
        expect(reInvite.statusCode).toBe(409);
    });

    test("revoked invitation cannot be accepted → 410", async () => {
        const invRes = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });
        const invId = invRes.body.data.id;

        const revRes = await request(app)
            .post(`/api/shares/invitations/${invId}/revoke`)
            .set(ownerAuth);
        expect(revRes.statusCode).toBe(200);
        expect(revRes.body.data.status).toBe("revoked");

        const acceptRes = await request(app)
            .post(`/api/shares/invitations/${invId}/accept`)
            .set(collabAuth);
        expect(acceptRes.statusCode).toBe(410);
    });

    test("expired invitation is rejected on accept → 410", async () => {
        mockDocs.taskInvitations.set("inv-expired", {
            taskId: "task-1",
            taskTitle: "Shared Sprint Planning",
            ownerId: "owner-uid",
            ownerName: "Owner Alice",
            ownerEmail: "owner@example.com",
            inviteeId: "collab-uid",
            inviteeEmail: "collab@example.com",
            inviteeName: "Collab Bob",
            permission: "edit",
            status: "pending",
            expiresAt: new Date(Date.now() - 3600 * 1000).toISOString(),
            createdAt: new Date(Date.now() - 8 * 86400 * 1000).toISOString(),
        });

        const acceptRes = await request(app)
            .post("/api/shares/invitations/inv-expired/accept")
            .set(collabAuth);
        expect(acceptRes.statusCode).toBe(410);
    });

    test("declining invitation marks it declined without granting access", async () => {
        const invRes = await request(app)
            .post("/api/shares/invite")
            .set(ownerAuth)
            .send({ taskId: "task-1", recipientEmail: "collab@example.com", permission: "edit" });
        const invId = invRes.body.data.id;

        const decRes = await request(app)
            .post(`/api/shares/invitations/${invId}/decline`)
            .set(collabAuth);
        expect(decRes.statusCode).toBe(200);
        expect(decRes.body.data.status).toBe("declined");

        const task = mockDocs.tasks.get("task-1");
        expect(task.collaboratorIds).toEqual([]);
    });
});

describe("Collaborator Permissions, Revocation & Version Conflict Handling", () => {
    beforeEach(() => {
        mockDocs.tasks.set("task-shared", {
            userId: "owner-uid",
            ownerId: "owner-uid",
            ownerName: "Owner Alice",
            ownerEmail: "owner@example.com",
            title: "Collab Doc",
            description: "Initial description",
            priority: "Medium",
            status: "In Progress",
            collaboratorIds: ["collab-uid"],
            collaboratorPermissions: { "collab-uid": "view" },
            sharedWith: [
                {
                    userId: "collab-uid",
                    name: "Collab Bob",
                    email: "collab@example.com",
                    avatar: "",
                    permission: "view",
                    sharedAt: new Date().toISOString(),
                },
            ],
            version: 2,
            activity: [],
        });
    });

    test("view-only collaborator cannot edit task → 403", async () => {
        const res = await request(app)
            .put("/api/tasks/task-shared")
            .set(collabAuth)
            .send({ title: "Hijacked Title" });
        expect(res.statusCode).toBe(403);
    });

    test("owner upgrades collaborator to edit → collaborator can update & complete, cannot delete", async () => {
        const permRes = await request(app)
            .put("/api/shares/tasks/task-shared/collaborators/collab-uid")
            .set(ownerAuth)
            .send({ permission: "edit" });
        expect(permRes.statusCode).toBe(200);

        const editRes = await request(app)
            .put("/api/tasks/task-shared")
            .set(collabAuth)
            .send({
                status: "Completed",
                userId: "collab-uid", // attempted ownership hijack must be stripped!
            });
        expect(editRes.statusCode).toBe(200);
        expect(editRes.body.data.status).toBe("Completed");
        expect(editRes.body.data.userId).toBe("owner-uid");

        const delRes = await request(app)
            .delete("/api/tasks/task-shared")
            .set(collabAuth);
        expect(delRes.statusCode).toBe(403);
    });

    test("stale expectedVersion triggers 409 VERSION_CONFLICT with latestTask", async () => {
        const res = await request(app)
            .put("/api/tasks/task-shared")
            .set(ownerAuth)
            .send({ title: "Updated Title", expectedVersion: 1 }); // task is at version 2
        expect(res.statusCode).toBe(409);
        expect(res.body.code).toBe("VERSION_CONFLICT");
        expect(res.body.latestTask).toBeDefined();
        expect(res.body.currentVersion).toBe(2);
    });

    test("unshared stranger cannot view or edit shared task", async () => {
        const getRes = await request(app).get("/api/tasks/task-shared").set(strangerAuth);
        expect(getRes.statusCode).toBe(404);

        const putRes = await request(app)
            .put("/api/tasks/task-shared")
            .set(strangerAuth)
            .send({ title: "No Access" });
        expect(putRes.statusCode).toBe(404);
    });

    test("owner removes collaborator → access immediately revoked", async () => {
        const rmRes = await request(app)
            .delete("/api/shares/tasks/task-shared/collaborators/collab-uid")
            .set(ownerAuth);
        expect(rmRes.statusCode).toBe(200);

        const getRes = await request(app).get("/api/tasks/task-shared").set(collabAuth);
        expect(getRes.statusCode).toBe(404);
    });

    test("email status returns unconfigured state safely without leaking secrets", async () => {
        const prevHost = process.env.SMTP_HOST;
        const prevUser = process.env.SMTP_USER;
        const prevPass = process.env.SMTP_PASS;

        try {
            process.env.SMTP_HOST = "smtp.example.com";
            process.env.SMTP_USER = "secret-user@example.com";
            process.env.SMTP_PASS = "super-secret-smtp-password";

            const configuredRes = await request(app).get("/api/shares/email-status").set(ownerAuth);
            expect(configuredRes.statusCode).toBe(200);
            expect(configuredRes.body.data.configured).toBe(true);
            expect(configuredRes.body.data.host).toBe("smtp.example.com");
            expect(configuredRes.body.data.pass).toBeUndefined();
            expect(configuredRes.body.data.user).toBeUndefined();
            expect(JSON.stringify(configuredRes.body)).not.toContain("super-secret-smtp-password");

            delete process.env.SMTP_HOST;
            delete process.env.SMTP_USER;
            delete process.env.SMTP_PASS;

            const res = await request(app).get("/api/shares/email-status").set(ownerAuth);
            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data).toMatchObject({
                configured: false,
                host: null,
            });
        } finally {
            if (prevHost !== undefined) process.env.SMTP_HOST = prevHost;
            else delete process.env.SMTP_HOST;
            if (prevUser !== undefined) process.env.SMTP_USER = prevUser;
            else delete process.env.SMTP_USER;
            if (prevPass !== undefined) process.env.SMTP_PASS = prevPass;
            else delete process.env.SMTP_PASS;
        }
    });

    test("test-email endpoint returns actionable 400 when SMTP is not configured", async () => {
        const res = await request(app)
            .post("/api/shares/test-email")
            .set(ownerAuth)
            .send({ email: "owner@test.com" });
        expect(res.statusCode).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.message).toMatch(/SMTP is not configured/i);
    });
});
