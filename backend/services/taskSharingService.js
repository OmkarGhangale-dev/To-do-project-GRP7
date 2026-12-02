/**
 * TaskFlow T-004 — Task Sharing & Permission Service (Provisional)
 *
 * Assigned module: Rashika
 * Responsibilities:
 *   - Secure recipient email validation & Firebase Auth / Firestore lookup
 *   - Atomic task sharing, permission updates, and unsharing via Firestore transactions
 *   - Reusable fail-closed permission evaluation helpers for Vedika's API layer
 *
 * NOTE: This module uses dependency injection (`createTaskSharingService`) so it never
 * eagerly initializes production Firebase credentials on import.
 */

const VALID_PERMISSIONS = Object.freeze(["view", "edit"]);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_ID_LENGTH = 128;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

class SharingServiceError extends Error {
    /**
     * @param {string} code
     * @param {number} statusCode
     * @param {string} message
     */
    constructor(code, statusCode, message) {
        super(message);
        this.name = "SharingServiceError";
        this.code = code;
        this.statusCode = statusCode;
    }
}

const isPlainObject = (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const assertValidUid = (uid, code = "VALIDATION_ERROR", statusCode = 400, label = "User ID") => {
    if (typeof uid !== "string" || !uid.trim()) {
        throw new SharingServiceError(code, statusCode, `${label} is required.`);
    }
    const clean = uid.trim();
    if (clean.length > MAX_ID_LENGTH || FORBIDDEN_KEYS.has(clean)) {
        throw new SharingServiceError(code, statusCode, `${label} is invalid.`);
    }
    return clean;
};

const assertValidTaskId = (taskId) => {
    if (typeof taskId !== "string" || !taskId.trim()) {
        throw new SharingServiceError("VALIDATION_ERROR", 400, "Task ID is required.");
    }
    const clean = taskId.trim();
    if (
        clean.length > MAX_ID_LENGTH ||
        clean.includes("/") ||
        clean === "." ||
        clean === ".." ||
        FORBIDDEN_KEYS.has(clean)
    ) {
        throw new SharingServiceError("VALIDATION_ERROR", 400, "Task ID is invalid.");
    }
    return clean;
};

const normalizeAndValidateEmail = (email) => {
    if (typeof email !== "string") {
        throw new SharingServiceError("INVALID_EMAIL", 400, "Recipient email must be a string.");
    }
    const normalized = email.trim().toLowerCase();
    if (!normalized || normalized.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(normalized)) {
        throw new SharingServiceError("INVALID_EMAIL", 400, "Please provide a valid recipient email address.");
    }
    return normalized;
};

const assertValidPermission = (permission) => {
    if (typeof permission !== "string" || !VALID_PERMISSIONS.includes(permission)) {
        throw new SharingServiceError(
            "INVALID_PERMISSION",
            400,
            "Permission must be either 'view' or 'edit'."
        );
    }
    return permission;
};

/**
 * Safely extract and validate existing sharing metadata from a task document.
 * Absent/undefined fields (legacy tasks) are treated as empty.
 * Malformed non-empty metadata fails explicitly rather than being silently discarded.
 */
const extractSharingState = (taskData) => {
    const rawShared = taskData.sharedWithIds;
    const rawPerms = taskData.permissions;

    let sharedWithIds = [];
    if (rawShared !== undefined && rawShared !== null) {
        if (!Array.isArray(rawShared)) {
            throw new SharingServiceError(
                "CORRUPT_SHARING_METADATA",
                500,
                "Task sharing metadata is malformed and cannot be safely updated."
            );
        }
        const seen = new Set();
        for (const item of rawShared) {
            if (typeof item !== "string" || !item.trim() || FORBIDDEN_KEYS.has(item.trim())) {
                throw new SharingServiceError(
                    "CORRUPT_SHARING_METADATA",
                    500,
                    "Task sharing recipient list contains an invalid entry."
                );
            }
            const cleanItem = item.trim();
            if (!seen.has(cleanItem)) {
                seen.add(cleanItem);
                sharedWithIds.push(cleanItem);
            }
        }
    }

    const permissions = {};
    if (rawPerms !== undefined && rawPerms !== null) {
        if (!isPlainObject(rawPerms)) {
            throw new SharingServiceError(
                "CORRUPT_SHARING_METADATA",
                500,
                "Task permissions metadata is malformed and cannot be safely updated."
            );
        }
        for (const key of Object.keys(rawPerms)) {
            if (FORBIDDEN_KEYS.has(key)) {
                throw new SharingServiceError(
                    "CORRUPT_SHARING_METADATA",
                    500,
                    "Task permissions metadata contains a forbidden key."
                );
            }
            const val = rawPerms[key];
            if (!VALID_PERMISSIONS.includes(val)) {
                throw new SharingServiceError(
                    "CORRUPT_SHARING_METADATA",
                    500,
                    "Task permissions metadata contains an invalid permission value."
                );
            }
            permissions[key] = val;
        }
    }

    return { sharedWithIds, permissions };
};

const wrapDatabaseError = (error) => {
    if (error instanceof SharingServiceError) {
        return error;
    }
    const code = error && error.code ? String(error.code) : "";
    if (code === "unavailable" || code === "deadline-exceeded" || code === "aborted") {
        return new SharingServiceError(
            "SERVICE_UNAVAILABLE",
            503,
            "Task sharing service is temporarily unavailable. Please try again."
        );
    }
    return new SharingServiceError(
        "DATABASE_ERROR",
        500,
        "Unable to complete task sharing operation due to a database error."
    );
};

/**
 * Dependency-injection factory for the task sharing service.
 *
 * @param {object} deps
 * @param {object} deps.db - Firestore instance (Admin SDK or emulator/mock)
 * @param {object} deps.auth - Firebase Auth instance (Admin SDK or emulator/mock)
 * @param {object} deps.Timestamp - Firestore Timestamp class/helper with `.now()`
 * @param {object} [deps.userModel] - Optional userModel with `getUserById(uid)`
 */
const createTaskSharingService = ({ db, auth, Timestamp, userModel } = {}) => {
    if (!db || typeof db.collection !== "function" || typeof db.runTransaction !== "function") {
        throw new Error("createTaskSharingService requires a valid Firestore 'db' instance.");
    }
    if (!auth || typeof auth.getUserByEmail !== "function") {
        throw new Error("createTaskSharingService requires a valid Firebase 'auth' instance.");
    }
    if (!Timestamp || typeof Timestamp.now !== "function") {
        throw new Error("createTaskSharingService requires a valid 'Timestamp' helper.");
    }

    const tasksCollection = () => db.collection("tasks");

    const fetchUserProfile = async (uid) => {
        if (userModel && typeof userModel.getUserById === "function") {
            return userModel.getUserById(uid);
        }
        const doc = await db.collection("users").doc(uid).get();
        if (!doc.exists) {
            return null;
        }
        return { id: doc.id, ...doc.data() };
    };

    /**
     * Resolve and validate a registered recipient by email.
     * Verifies both Firebase Auth account status and Firestore user profile eligibility.
     */
    const resolveRecipient = async (email) => {
        const normalizedEmail = normalizeAndValidateEmail(email);

        let userRecord;
        try {
            userRecord = await auth.getUserByEmail(normalizedEmail);
        } catch (err) {
            const errCode = err && err.code ? String(err.code) : "";
            if (errCode === "auth/user-not-found") {
                throw new SharingServiceError(
                    "RECIPIENT_NOT_FOUND",
                    404,
                    "No registered user found with this email address."
                );
            }
            if (errCode === "auth/invalid-email") {
                throw new SharingServiceError(
                    "INVALID_EMAIL",
                    400,
                    "Please provide a valid recipient email address."
                );
            }
            throw new SharingServiceError(
                "SERVICE_UNAVAILABLE",
                503,
                "Unable to verify recipient account at this time."
            );
        }

        if (!userRecord || !userRecord.uid) {
            throw new SharingServiceError(
                "RECIPIENT_NOT_FOUND",
                404,
                "No registered user found with this email address."
            );
        }

        if (userRecord.disabled === true) {
            throw new SharingServiceError(
                "RECIPIENT_DISABLED",
                403,
                "This recipient account is disabled and cannot receive shared tasks."
            );
        }

        let profile;
        try {
            profile = await fetchUserProfile(userRecord.uid);
        } catch (err) {
            throw wrapDatabaseError(err);
        }

        if (!profile) {
            throw new SharingServiceError(
                "RECIPIENT_NOT_FOUND",
                404,
                "Recipient user profile was not found."
            );
        }

        if (profile.accountStatus !== "active") {
            throw new SharingServiceError(
                "RECIPIENT_DISABLED",
                403,
                "Recipient account is not active and cannot receive shared tasks."
            );
        }

        return {
            uid: userRecord.uid,
            email: (userRecord.email || normalizedEmail).trim().toLowerCase(),
            displayName: (profile.name || userRecord.displayName || "").trim()
        };
    };

    /**
     * Check if `uid` is the owner (`task.userId === uid`).
     */
    const isTaskOwner = (task, uid) => {
        if (!isPlainObject(task) || typeof uid !== "string" || !uid.trim()) {
            return false;
        }
        return task.userId === uid.trim();
    };

    /**
     * Evaluate effective permission for `uid` on `task`:
     * returns "owner" | "view" | "edit" | null.
     * Fail-closed: requires both membership in `sharedWithIds` AND an own-property
     * valid entry in `permissions`.
     */
    const getTaskPermission = (task, uid) => {
        if (!isPlainObject(task) || typeof uid !== "string" || !uid.trim()) {
            return null;
        }
        const cleanUid = uid.trim();
        if (FORBIDDEN_KEYS.has(cleanUid)) {
            return null;
        }

        if (task.userId === cleanUid) {
            return "owner";
        }

        if (!Array.isArray(task.sharedWithIds) || !task.sharedWithIds.includes(cleanUid)) {
            return null;
        }

        if (!isPlainObject(task.permissions)) {
            return null;
        }

        if (!Object.prototype.hasOwnProperty.call(task.permissions, cleanUid)) {
            return null;
        }

        const perm = task.permissions[cleanUid];
        return VALID_PERMISSIONS.includes(perm) ? perm : null;
    };

    const canViewTask = (task, uid) => getTaskPermission(task, uid) !== null;

    const canEditTask = (task, uid) => {
        const perm = getTaskPermission(task, uid);
        return perm === "owner" || perm === "edit";
    };

    /**
     * Share an existing task with a registered recipient (or update their permission).
     */
    const shareTask = async ({ taskId, actorUid, recipientEmail, permission } = {}) => {
        const cleanActorUid = assertValidUid(actorUid, "UNAUTHENTICATED", 401, "Authenticated user ID");
        const cleanTaskId = assertValidTaskId(taskId);
        const normalizedEmail = normalizeAndValidateEmail(recipientEmail);
        const validPermission = assertValidPermission(permission);

        const taskRef = tasksCollection().doc(cleanTaskId);

        // Pre-lookup ownership check prevents non-owners from probing registered emails
        let preSnap;
        try {
            preSnap = await taskRef.get();
        } catch (err) {
            throw wrapDatabaseError(err);
        }

        if (!preSnap.exists) {
            throw new SharingServiceError("TASK_NOT_FOUND", 404, "Task not found.");
        }

        const preData = preSnap.data() || {};
        if (preData.userId !== cleanActorUid) {
            throw new SharingServiceError(
                "FORBIDDEN_NOT_OWNER",
                403,
                "You can only share tasks you own."
            );
        }

        const recipient = await resolveRecipient(normalizedEmail);

        if (recipient.uid === cleanActorUid) {
            throw new SharingServiceError(
                "SELF_SHARE_NOT_ALLOWED",
                400,
                "You cannot share a task with yourself."
            );
        }

        try {
            return await db.runTransaction(async (tx) => {
                const snap = await tx.get(taskRef);
                if (!snap.exists) {
                    throw new SharingServiceError("TASK_NOT_FOUND", 404, "Task not found.");
                }

                const data = snap.data() || {};
                if (data.userId !== cleanActorUid) {
                    throw new SharingServiceError(
                        "FORBIDDEN_NOT_OWNER",
                        403,
                        "You can only share tasks you own."
                    );
                }

                const { sharedWithIds, permissions } = extractSharingState(data);

                const hadMembership = sharedWithIds.includes(recipient.uid);
                const hadOwnPerm = Object.prototype.hasOwnProperty.call(permissions, recipient.uid);
                const previousPerm = hadOwnPerm ? permissions[recipient.uid] : null;
                const alreadyShared = hadMembership && previousPerm === validPermission;

                const nextSharedWithIds = hadMembership
                    ? [...sharedWithIds]
                    : [...sharedWithIds, recipient.uid];

                const nextPermissions = {
                    ...permissions,
                    [recipient.uid]: validPermission
                };

                if (!alreadyShared) {
                    tx.update(taskRef, {
                        sharedWithIds: nextSharedWithIds,
                        permissions: nextPermissions,
                        updatedAt: Timestamp.now()
                    });
                }

                return {
                    taskId: cleanTaskId,
                    recipient: {
                        uid: recipient.uid,
                        permission: validPermission
                    },
                    sharedWithIds: nextSharedWithIds,
                    permissions: nextPermissions,
                    alreadyShared
                };
            });
        } catch (err) {
            throw wrapDatabaseError(err);
        }
    };

    /**
     * Revoke a recipient's access to a task by UID (idempotent).
     * Does not require the recipient account to still exist or be active.
     */
    const unshareTask = async ({ taskId, actorUid, recipientUid } = {}) => {
        const cleanActorUid = assertValidUid(actorUid, "UNAUTHENTICATED", 401, "Authenticated user ID");
        const cleanTaskId = assertValidTaskId(taskId);
        const cleanRecipientUid = assertValidUid(recipientUid, "VALIDATION_ERROR", 400, "Recipient UID");

        const taskRef = tasksCollection().doc(cleanTaskId);

        try {
            return await db.runTransaction(async (tx) => {
                const snap = await tx.get(taskRef);
                if (!snap.exists) {
                    throw new SharingServiceError("TASK_NOT_FOUND", 404, "Task not found.");
                }

                const data = snap.data() || {};
                if (data.userId !== cleanActorUid) {
                    throw new SharingServiceError(
                        "FORBIDDEN_NOT_OWNER",
                        403,
                        "You can only unshare tasks you own."
                    );
                }

                const { sharedWithIds, permissions } = extractSharingState(data);

                const inList = sharedWithIds.includes(cleanRecipientUid);
                const inPerms = Object.prototype.hasOwnProperty.call(permissions, cleanRecipientUid);
                const wasShared = inList || inPerms;

                if (!wasShared) {
                    return {
                        taskId: cleanTaskId,
                        removedUid: cleanRecipientUid,
                        sharedWithIds,
                        permissions,
                        wasShared: false
                    };
                }

                const nextSharedWithIds = sharedWithIds.filter((id) => id !== cleanRecipientUid);
                const nextPermissions = { ...permissions };
                delete nextPermissions[cleanRecipientUid];

                tx.update(taskRef, {
                    sharedWithIds: nextSharedWithIds,
                    permissions: nextPermissions,
                    updatedAt: Timestamp.now()
                });

                return {
                    taskId: cleanTaskId,
                    removedUid: cleanRecipientUid,
                    sharedWithIds: nextSharedWithIds,
                    permissions: nextPermissions,
                    wasShared: true
                };
            });
        } catch (err) {
            throw wrapDatabaseError(err);
        }
    };

    return {
        resolveRecipient,
        shareTask,
        unshareTask,
        isTaskOwner,
        getTaskPermission,
        canViewTask,
        canEditTask
    };
};

/**
 * Lazy default factory wired to the repository's Firebase Admin SDK and userModel.
 * Only imports `../config/db` when invoked, preserving zero side effects on module import.
 */
const createDefaultTaskSharingService = () => {
    const { db, auth, Timestamp } = require("../config/db");
    const userModel = require("../models/userModel");
    return createTaskSharingService({ db, auth, Timestamp, userModel });
};

module.exports = {
    createTaskSharingService,
    createDefaultTaskSharingService,
    SharingServiceError,
    VALID_PERMISSIONS
};
