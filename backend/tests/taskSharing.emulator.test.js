/**
 * TaskFlow T-004 — Firebase Emulator Integration Tests for taskSharingService
 *
 * SAFETY GUARD (FAIL-CLOSED):
 *   - Runs ONLY when FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST are set
 *     AND FIREBASE_PROJECT_ID starts with "demo-" (e.g. "demo-taskflow-test").
 *   - Never falls back to a production Firebase project or service account credentials.
 *   - Default `npm test` skips this suite cleanly when emulator env vars are absent.
 */

// `jwks-rsa` pulls in pure-ESM `jose`, which Jest's CJS runner cannot parse without Babel.
// Stubbing `jwks-rsa` allows real `firebase-admin/auth` and `firebase-admin/firestore`
// to run inside Jest against the local Auth and Firestore Emulators.
jest.mock("jwks-rsa", () => ({ JwksClient: jest.fn() }));

const { createTaskSharingService, SharingServiceError } = require("../services/taskSharingService");

const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;

const isSafeEmulatorEnv = Boolean(
    FIRESTORE_HOST &&
    AUTH_HOST &&
    PROJECT_ID &&
    PROJECT_ID.startsWith("demo-")
);

const describeEmulator = isSafeEmulatorEnv ? describe : describe.skip;

describeEmulator("taskSharingService (Firebase Emulator integration tests)", () => {
    let app;
    let db;
    let auth;
    let Timestamp;
    let service;

    const ownerEmail = "owner.emu@example.com";
    const bobEmail = "bob.emu@example.com";
    const carolEmail = "carol.emu@example.com";

    let ownerUid;
    let bobUid;
    let carolUid;

    beforeAll(async () => {
        const { initializeApp, getApps, deleteApp } = require("firebase-admin/app");
        const { getFirestore, Timestamp: FsTimestamp } = require("firebase-admin/firestore");
        const { getAuth } = require("firebase-admin/auth");

        for (const existing of getApps()) {
            await deleteApp(existing);
        }

        app = initializeApp({ projectId: PROJECT_ID }, "emulator-test-app");
        db = getFirestore(app);
        auth = getAuth(app);
        Timestamp = FsTimestamp;
        service = createTaskSharingService({ db, auth, Timestamp });

        const createOrResetUser = async (email, displayName) => {
            try {
                const existing = await auth.getUserByEmail(email);
                await auth.deleteUser(existing.uid);
            } catch (err) {
                if (err.code !== "auth/user-not-found") throw err;
            }
            const created = await auth.createUser({ email, displayName, password: "Password123!" });
            await db.collection("users").doc(created.uid).set({
                name: displayName,
                email,
                role: "user",
                accountStatus: "active",
                createdAt: Timestamp.now(),
                updatedAt: Timestamp.now()
            });
            return created.uid;
        };

        ownerUid = await createOrResetUser(ownerEmail, "Owner Emulator");
        bobUid = await createOrResetUser(bobEmail, "Bob Emulator");
        carolUid = await createOrResetUser(carolEmail, "Carol Emulator");
    });

    afterAll(async () => {
        if (app) {
            const { deleteApp } = require("firebase-admin/app");
            await deleteApp(app);
        }
    });

    const createTaskDoc = async (id, overrides = {}) => {
        const data = {
            userId: ownerUid,
            title: "Emulator Test Task",
            description: "Integration test task",
            priority: "High",
            status: "Pending",
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
            ...overrides
        };
        await db.collection("tasks").doc(id).set(data);
        return id;
    };

    test("1. Real Firebase Auth email-to-UID lookup", async () => {
        const recipient = await service.resolveRecipient(`  ${bobEmail.toUpperCase()}  `);
        expect(recipient).toEqual({
            uid: bobUid,
            email: bobEmail,
            displayName: "Bob Emulator"
        });
    });

    test("2-3. Owner shares a Firestore task and sharedWithIds + permissions persist", async () => {
        const taskId = await createTaskDoc("emu-task-share-1");

        const result = await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "view"
        });

        expect(result.alreadyShared).toBe(false);
        expect(result.sharedWithIds).toEqual([bobUid]);
        expect(result.permissions).toEqual({ [bobUid]: "view" });

        const snap = await db.collection("tasks").doc(taskId).get();
        expect(snap.data().sharedWithIds).toEqual([bobUid]);
        expect(snap.data().permissions).toEqual({ [bobUid]: "view" });
    });

    test("4-5. Permission changes persist and duplicate shares do not duplicate UIDs", async () => {
        const taskId = await createTaskDoc("emu-task-perm-2");

        await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "view"
        });

        const dup = await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "view"
        });
        expect(dup.alreadyShared).toBe(true);
        expect(dup.sharedWithIds).toEqual([bobUid]);

        const changed = await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "edit"
        });
        expect(changed.alreadyShared).toBe(false);
        expect(changed.sharedWithIds).toEqual([bobUid]);
        expect(changed.permissions).toEqual({ [bobUid]: "edit" });

        const snap = await db.collection("tasks").doc(taskId).get();
        expect(snap.data().sharedWithIds).toEqual([bobUid]);
        expect(snap.data().permissions).toEqual({ [bobUid]: "edit" });
    });

    test("6-8. Unshare removes recipient from both fields, preserves existing fields and other recipients", async () => {
        const taskId = await createTaskDoc("emu-task-unshare-3");

        await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "edit"
        });
        await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: carolEmail,
            permission: "view"
        });

        const unshared = await service.unshareTask({
            taskId,
            actorUid: ownerUid,
            recipientUid: bobUid
        });
        expect(unshared.wasShared).toBe(true);
        expect(unshared.sharedWithIds).toEqual([carolUid]);
        expect(unshared.permissions).toEqual({ [carolUid]: "view" });

        const snap = await db.collection("tasks").doc(taskId).get();
        const saved = snap.data();
        expect(saved.title).toBe("Emulator Test Task");
        expect(saved.userId).toBe(ownerUid);
        expect(saved.priority).toBe("High");
        expect(saved.sharedWithIds).toEqual([carolUid]);
        expect(saved.permissions).toEqual({ [carolUid]: "view" });
    });

    test("9. Concurrent sharing with different recipients preserves both via Firestore transactions", async () => {
        const taskId = await createTaskDoc("emu-task-concurrent-4");

        await Promise.all([
            service.shareTask({
                taskId,
                actorUid: ownerUid,
                recipientEmail: bobEmail,
                permission: "view"
            }),
            service.shareTask({
                taskId,
                actorUid: ownerUid,
                recipientEmail: carolEmail,
                permission: "edit"
            })
        ]);

        const snap = await db.collection("tasks").doc(taskId).get();
        const saved = snap.data();
        expect(new Set(saved.sharedWithIds)).toEqual(new Set([bobUid, carolUid]));
        expect(saved.sharedWithIds).toHaveLength(2);
        expect(saved.permissions).toEqual({
            [bobUid]: "view",
            [carolUid]: "edit"
        });
    });

    test("10. Concurrent sharing and unsharing leaves consistent metadata", async () => {
        const taskId = await createTaskDoc("emu-task-concurrent-5");
        await service.shareTask({
            taskId,
            actorUid: ownerUid,
            recipientEmail: bobEmail,
            permission: "view"
        });

        await Promise.all([
            service.shareTask({
                taskId,
                actorUid: ownerUid,
                recipientEmail: carolEmail,
                permission: "edit"
            }),
            service.unshareTask({
                taskId,
                actorUid: ownerUid,
                recipientUid: bobUid
            })
        ]);

        const snap = await db.collection("tasks").doc(taskId).get();
        const saved = snap.data();
        expect(saved.sharedWithIds).toEqual([carolUid]);
        expect(saved.permissions).toEqual({ [carolUid]: "edit" });
    });

    test("11. Missing task handling returns 404 TASK_NOT_FOUND", async () => {
        await expect(
            service.shareTask({
                taskId: "emu-missing-task-999",
                actorUid: ownerUid,
                recipientEmail: bobEmail,
                permission: "view"
            })
        ).rejects.toMatchObject({ code: "TASK_NOT_FOUND", statusCode: 404 });
    });

    test("12. Transaction failure without partial writes leaves task untouched", async () => {
        const taskId = await createTaskDoc("emu-task-corrupt-6", {
            sharedWithIds: "corrupt-value",
            permissions: { [bobUid]: "view" }
        });

        await expect(
            service.shareTask({
                taskId,
                actorUid: ownerUid,
                recipientEmail: carolEmail,
                permission: "edit"
            })
        ).rejects.toBeInstanceOf(SharingServiceError);

        const snap = await db.collection("tasks").doc(taskId).get();
        expect(snap.data().sharedWithIds).toBe("corrupt-value");
        expect(snap.data().permissions).toEqual({ [bobUid]: "view" });
    });
});
