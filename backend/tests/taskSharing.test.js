/**
 * TaskFlow T-004 — Unit Tests for taskSharingService (Mocked Dependencies)
 *
 * NOTE: These unit tests use injected in-memory mock Firestore/Auth dependencies.
 * Real Firestore transaction concurrency is tested separately in
 * `tests/taskSharing.emulator.test.js` against the Firebase Emulator Suite.
 */

const {
    createTaskSharingService,
    SharingServiceError
} = require("../services/taskSharingService");

const makeFakeStore = (initialTasks = {}, initialUsers = {}, authUsers = {}) => {
    const tasks = new Map(
        Object.entries(initialTasks).map(([id, data]) => [id, JSON.parse(JSON.stringify(data))])
    );
    const users = new Map(
        Object.entries(initialUsers).map(([id, data]) => [id, JSON.parse(JSON.stringify(data))])
    );
    const authByEmail = new Map(
        Object.entries(authUsers).map(([email, rec]) => [email.toLowerCase(), { ...rec }])
    );

    const makeDocRef = (colName, id) => ({
        id,
        path: `${colName}/${id}`,
        get: jest.fn(async () => {
            const store = colName === "tasks" ? tasks : users;
            if (!store.has(id)) {
                return { exists: false, id, data: () => undefined };
            }
            const copy = JSON.parse(JSON.stringify(store.get(id)));
            return { exists: true, id, data: () => copy };
        })
    });

    const db = {
        collection: jest.fn((colName) => ({
            doc: jest.fn((id) => makeDocRef(colName, id))
        })),
        runTransaction: jest.fn(async (callback) => {
            const pendingUpdates = [];
            const tx = {
                get: jest.fn(async (docRef) => docRef.get()),
                update: jest.fn((docRef, patch) => {
                    pendingUpdates.push({ id: docRef.id, patch });
                })
            };
            const result = await callback(tx);
            for (const { id, patch } of pendingUpdates) {
                const existing = tasks.get(id) || {};
                tasks.set(id, { ...existing, ...JSON.parse(JSON.stringify(patch)) });
            }
            return result;
        }),
        _tasks: tasks
    };

    const auth = {
        getUserByEmail: jest.fn(async (email) => {
            const rec = authByEmail.get(String(email).toLowerCase());
            if (!rec) {
                const err = new Error("There is no user record corresponding to the provided identifier.");
                err.code = "auth/user-not-found";
                throw err;
            }
            return { ...rec };
        })
    };

    const userModel = {
        getUserById: jest.fn(async (uid) => {
            if (!users.has(uid)) return null;
            return { id: uid, ...JSON.parse(JSON.stringify(users.get(uid))) };
        })
    };

    const Timestamp = {
        now: jest.fn(() => ({ _seconds: 1733184000, _nanoseconds: 0 }))
    };

    const service = createTaskSharingService({ db, auth, Timestamp, userModel });
    return { service, db, auth, userModel, Timestamp, tasks };
};

describe("taskSharingService (unit tests with injected mocks)", () => {
    const baseTasks = {
        "task-1": {
            userId: "uid-owner",
            title: "Prepare quiz questions",
            description: "Chapter 1-3",
            priority: "High",
            status: "Pending",
            sharedWithIds: ["uid-existing"],
            permissions: { "uid-existing": "view" }
        },
        "task-legacy": {
            userId: "uid-owner",
            title: "Legacy task without sharing fields",
            priority: "Medium",
            status: "In Progress"
        },
        "task-corrupt": {
            userId: "uid-owner",
            title: "Corrupt sharing metadata",
            sharedWithIds: "not-an-array",
            permissions: ["view"]
        }
    };

    const baseUsers = {
        "uid-owner": { name: "Owner User", email: "owner@example.com", accountStatus: "active" },
        "uid-bob": { name: "Bob Editor", email: "bob@example.com", accountStatus: "active" },
        "uid-existing": { name: "Existing Viewer", email: "existing@example.com", accountStatus: "active" },
        "uid-disabled": { name: "Disabled User", email: "disabled@example.com", accountStatus: "active" },
        "uid-suspended": { name: "Suspended User", email: "suspended@example.com", accountStatus: "suspended" }
    };

    const baseAuthUsers = {
        "owner@example.com": { uid: "uid-owner", email: "owner@example.com", disabled: false },
        "bob@example.com": { uid: "uid-bob", email: "bob@example.com", disabled: false },
        "existing@example.com": { uid: "uid-existing", email: "existing@example.com", disabled: false },
        "disabled@example.com": { uid: "uid-disabled", email: "disabled@example.com", disabled: true },
        "suspended@example.com": { uid: "uid-suspended", email: "suspended@example.com", disabled: false },
        "noprofile@example.com": { uid: "uid-noprofile", email: "noprofile@example.com", disabled: false }
    };

    test("1. Valid sharing by owner grants access and persists metadata", async () => {
        const { service, tasks } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);

        const res = await service.shareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientEmail: "bob@example.com",
            permission: "edit"
        });

        expect(res).toEqual({
            taskId: "task-1",
            recipient: { uid: "uid-bob", permission: "edit" },
            sharedWithIds: ["uid-existing", "uid-bob"],
            permissions: { "uid-existing": "view", "uid-bob": "edit" },
            alreadyShared: false
        });
        expect(tasks.get("task-1").sharedWithIds).toEqual(["uid-existing", "uid-bob"]);
        expect(tasks.get("task-1").permissions).toEqual({ "uid-existing": "view", "uid-bob": "edit" });
    });

    test("2. Missing actor UID is rejected with 401 UNAUTHENTICATED", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "task-1",
                actorUid: "",
                recipientEmail: "bob@example.com",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "UNAUTHENTICATED", statusCode: 401 });
    });

    test("3. Invalid task ID is rejected with 400 VALIDATION_ERROR", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "bad/task/id",
                actorUid: "uid-owner",
                recipientEmail: "bob@example.com",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
    });

    test("4. Missing task is rejected with 404 TASK_NOT_FOUND", async () => {
        const { service, auth } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "nonexistent-task",
                actorUid: "uid-owner",
                recipientEmail: "bob@example.com",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "TASK_NOT_FOUND", statusCode: 404 });
        expect(auth.getUserByEmail).not.toHaveBeenCalled();
    });

    test("5. Invalid recipient email is rejected with 400 INVALID_EMAIL", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "task-1",
                actorUid: "uid-owner",
                recipientEmail: "not-an-email",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "INVALID_EMAIL", statusCode: 400 });
    });

    test("6. Email normalization trims whitespace and lowercases email", async () => {
        const { service, auth } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        const recipient = await service.resolveRecipient("  Bob@Example.COM  ");
        expect(auth.getUserByEmail).toHaveBeenCalledWith("bob@example.com");
        expect(recipient).toEqual({
            uid: "uid-bob",
            email: "bob@example.com",
            displayName: "Bob Editor"
        });
    });

    test("7. Nonexistent recipient is rejected with 404 RECIPIENT_NOT_FOUND", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.resolveRecipient("ghost@example.com")
        ).rejects.toMatchObject({ code: "RECIPIENT_NOT_FOUND", statusCode: 404 });
    });

    test("8. Disabled Firebase recipient is rejected with 403 RECIPIENT_DISABLED", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.resolveRecipient("disabled@example.com")
        ).rejects.toMatchObject({ code: "RECIPIENT_DISABLED", statusCode: 403 });
    });

    test("9. Ineligible Firestore user profile (accountStatus != active) is rejected", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.resolveRecipient("suspended@example.com")
        ).rejects.toMatchObject({ code: "RECIPIENT_DISABLED", statusCode: 403 });
    });

    test("10. Missing Firestore user profile is rejected without auto-creating profile", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.resolveRecipient("noprofile@example.com")
        ).rejects.toMatchObject({ code: "RECIPIENT_NOT_FOUND", statusCode: 404 });
    });

    test("11. Invalid permission is rejected with 400 INVALID_PERMISSION", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "task-1",
                actorUid: "uid-owner",
                recipientEmail: "bob@example.com",
                permission: "admin"
            })
        ).rejects.toMatchObject({ code: "INVALID_PERMISSION", statusCode: 400 });
    });

    test("12. Self-sharing is rejected with 400 SELF_SHARE_NOT_ALLOWED", async () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        await expect(
            service.shareTask({
                taskId: "task-1",
                actorUid: "uid-owner",
                recipientEmail: "owner@example.com",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "SELF_SHARE_NOT_ALLOWED", statusCode: 400 });
    });

    test("13-16. Viewer, Editor, and unrelated user cannot share AND recipient lookup is NOT called", async () => {
        const { service, auth } = makeFakeStore(
            {
                ...baseTasks,
                "task-1": {
                    ...baseTasks["task-1"],
                    sharedWithIds: ["uid-existing", "uid-bob"],
                    permissions: { "uid-existing": "view", "uid-bob": "edit" }
                }
            },
            baseUsers,
            baseAuthUsers
        );

        for (const actorUid of ["uid-existing", "uid-bob", "uid-stranger"]) {
            await expect(
                service.shareTask({
                    taskId: "task-1",
                    actorUid,
                    recipientEmail: "bob@example.com",
                    permission: "view"
                })
            ).rejects.toMatchObject({ code: "FORBIDDEN_NOT_OWNER", statusCode: 403 });
        }
        expect(auth.getUserByEmail).not.toHaveBeenCalled();
    });

    test("17. Duplicate share with same permission is idempotent and avoids duplicate UID", async () => {
        const { service, db } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);

        const res = await service.shareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientEmail: "existing@example.com",
            permission: "view"
        });

        expect(res.alreadyShared).toBe(true);
        expect(res.sharedWithIds).toEqual(["uid-existing"]);
        expect(res.permissions).toEqual({ "uid-existing": "view" });
        expect(db.runTransaction).toHaveBeenCalledTimes(1);
    });

    test("18-19. View-to-edit and edit-to-view permission changes update without duplicating UID", async () => {
        const { service, tasks } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);

        const toEdit = await service.shareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientEmail: "existing@example.com",
            permission: "edit"
        });
        expect(toEdit.alreadyShared).toBe(false);
        expect(toEdit.sharedWithIds).toEqual(["uid-existing"]);
        expect(toEdit.permissions).toEqual({ "uid-existing": "edit" });

        const toView = await service.shareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientEmail: "existing@example.com",
            permission: "view"
        });
        expect(toView.alreadyShared).toBe(false);
        expect(toView.sharedWithIds).toEqual(["uid-existing"]);
        expect(tasks.get("task-1").permissions).toEqual({ "uid-existing": "view" });
    });

    test("20-22. Legacy task without sharing fields, unrelated fields preserved, other recipients preserved", async () => {
        const { service, tasks } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);

        await service.shareTask({
            taskId: "task-legacy",
            actorUid: "uid-owner",
            recipientEmail: "bob@example.com",
            permission: "view"
        });

        expect(tasks.get("task-legacy")).toMatchObject({
            userId: "uid-owner",
            title: "Legacy task without sharing fields",
            priority: "Medium",
            status: "In Progress",
            sharedWithIds: ["uid-bob"],
            permissions: { "uid-bob": "view" }
        });

        await service.shareTask({
            taskId: "task-legacy",
            actorUid: "uid-owner",
            recipientEmail: "existing@example.com",
            permission: "edit"
        });

        expect(tasks.get("task-legacy").permissions).toEqual({
            "uid-bob": "view",
            "uid-existing": "edit"
        });
    });

    test("23-29. Unshare by owner, rejection for non-owners, deleted/disabled recipients, repeated unshare", async () => {
        const { service, tasks } = makeFakeStore(
            {
                ...baseTasks,
                "task-1": {
                    ...baseTasks["task-1"],
                    sharedWithIds: ["uid-existing", "uid-bob", "uid-deleted", "uid-disabled"],
                    permissions: {
                        "uid-existing": "view",
                        "uid-bob": "edit",
                        "uid-deleted": "view",
                        "uid-disabled": "edit"
                    }
                }
            },
            baseUsers,
            baseAuthUsers
        );

        // Non-owners rejected
        for (const actorUid of ["uid-existing", "uid-bob", "uid-stranger"]) {
            await expect(
                service.unshareTask({ taskId: "task-1", actorUid, recipientUid: "uid-existing" })
            ).rejects.toMatchObject({ code: "FORBIDDEN_NOT_OWNER", statusCode: 403 });
        }

        // Revoke deleted & disabled recipients without requiring Auth lookup
        const revDeleted = await service.unshareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientUid: "uid-deleted"
        });
        expect(revDeleted.wasShared).toBe(true);

        const revDisabled = await service.unshareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientUid: "uid-disabled"
        });
        expect(revDisabled.wasShared).toBe(true);

        // Owner unshares bob, preserving existing viewer
        const revBob = await service.unshareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientUid: "uid-bob"
        });
        expect(revBob).toMatchObject({
            taskId: "task-1",
            removedUid: "uid-bob",
            sharedWithIds: ["uid-existing"],
            permissions: { "uid-existing": "view" },
            wasShared: true
        });
        expect(tasks.get("task-1").permissions).toEqual({ "uid-existing": "view" });

        // Repeated unshare is idempotent
        const repeat = await service.unshareTask({
            taskId: "task-1",
            actorUid: "uid-owner",
            recipientUid: "uid-bob"
        });
        expect(repeat.wasShared).toBe(false);
    });

    test("30-37. Permission helpers (owner, viewer, editor, unrelated, missing/inconsistent/inherited)", () => {
        const { service } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);
        const task = {
            userId: "uid-owner",
            sharedWithIds: ["uid-viewer", "uid-editor", "uid-missing-perm", "uid-bad-perm", "toString"],
            permissions: {
                "uid-viewer": "view",
                "uid-editor": "edit",
                "uid-only-map": "edit",
                "uid-bad-perm": "admin"
            }
        };

        // 30. Owner
        expect(service.isTaskOwner(task, "uid-owner")).toBe(true);
        expect(service.getTaskPermission(task, "uid-owner")).toBe("owner");
        expect(service.canViewTask(task, "uid-owner")).toBe(true);
        expect(service.canEditTask(task, "uid-owner")).toBe(true);

        // 31. Viewer
        expect(service.isTaskOwner(task, "uid-viewer")).toBe(false);
        expect(service.getTaskPermission(task, "uid-viewer")).toBe("view");
        expect(service.canViewTask(task, "uid-viewer")).toBe(true);
        expect(service.canEditTask(task, "uid-viewer")).toBe(false);

        // 32. Editor
        expect(service.isTaskOwner(task, "uid-editor")).toBe(false);
        expect(service.getTaskPermission(task, "uid-editor")).toBe("edit");
        expect(service.canViewTask(task, "uid-editor")).toBe(true);
        expect(service.canEditTask(task, "uid-editor")).toBe(true);

        // 33. Unrelated user
        expect(service.getTaskPermission(task, "uid-stranger")).toBeNull();
        expect(service.canViewTask(task, "uid-stranger")).toBe(false);
        expect(service.canEditTask(task, "uid-stranger")).toBe(false);

        // 34. Missing permissions on legacy task
        expect(service.getTaskPermission({ userId: "uid-owner" }, "uid-viewer")).toBeNull();

        // 35. Inconsistent membership vs map
        expect(service.getTaskPermission(task, "uid-missing-perm")).toBeNull();
        expect(service.getTaskPermission(task, "uid-only-map")).toBeNull();

        // 36. Invalid permission stored in DB
        expect(service.getTaskPermission(task, "uid-bad-perm")).toBeNull();

        // 37. Inherited Object.prototype properties do not grant access
        expect(service.getTaskPermission(task, "toString")).toBeNull();
        expect(service.getTaskPermission(task, "constructor")).toBeNull();
        expect(service.getTaskPermission(task, "__proto__")).toBeNull();
        expect(service.getTaskPermission({ userId: "uid-owner", sharedWithIds: ["x"], permissions: ["view"] }, "x")).toBeNull();
    });

    test("38-40. Transaction failure, Auth service failure, corrupt metadata, and safe error propagation", async () => {
        const { service, db, auth } = makeFakeStore(baseTasks, baseUsers, baseAuthUsers);

        // Corrupt sharing metadata fails explicitly rather than discarding
        await expect(
            service.shareTask({
                taskId: "task-corrupt",
                actorUid: "uid-owner",
                recipientEmail: "bob@example.com",
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "CORRUPT_SHARING_METADATA", statusCode: 500 });

        // Transaction failure is sanitized
        db.runTransaction.mockRejectedValueOnce(new Error("Internal gRPC secret connection string"));
        try {
            await service.shareTask({
                taskId: "task-1",
                actorUid: "uid-owner",
                recipientEmail: "bob@example.com",
                permission: "view"
            });
            throw new Error("Expected shareTask to reject");
        } catch (err) {
            expect(err).toBeInstanceOf(SharingServiceError);
            expect(err.statusCode).toBe(500);
            expect(err.code).toBe("DATABASE_ERROR");
            expect(err.message).not.toContain("gRPC");
        }

        // Auth service failure is sanitized as 503
        auth.getUserByEmail.mockRejectedValueOnce(new Error("Raw Firebase network secret"));
        try {
            await service.resolveRecipient("bob@example.com");
            throw new Error("Expected resolveRecipient to reject");
        } catch (err) {
            expect(err).toBeInstanceOf(SharingServiceError);
            expect(err.statusCode).toBe(503);
            expect(err.code).toBe("SERVICE_UNAVAILABLE");
            expect(err.message).not.toContain("secret");
        }
    });
});
