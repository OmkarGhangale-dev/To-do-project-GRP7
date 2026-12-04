const { db } = require("../config/db");

// Lazy getter — called inside each function so Firebase is always initialized
const tasksCollection = () => db.collection("tasks");

const createTask = async (taskData) => {
    const docRef = await tasksCollection().add(taskData);

    return {
        id: docRef.id,
        ...taskData
    };
};

const sortTasksDesc = (tasks) => {
    tasks.sort((a, b) => {
        const timeA = a.createdAt?.toMillis
            ? a.createdAt.toMillis()
            : (a.createdAt?._seconds ? a.createdAt._seconds * 1000 : new Date(a.createdAt || 0).getTime());
        const timeB = b.createdAt?.toMillis
            ? b.createdAt.toMillis()
            : (b.createdAt?._seconds ? b.createdAt._seconds * 1000 : new Date(b.createdAt || 0).getTime());
        return timeB - timeA;
    });
    return tasks;
};

/**
 * Fetch both owned tasks (userId == uid) and tasks shared with the user (collaboratorIds contains uid).
 */
const getTasksByUser = async (userId) => {
    try {
        const [ownedSnap, sharedSnap] = await Promise.all([
            tasksCollection().where("userId", "==", userId).get(),
            tasksCollection().where("collaboratorIds", "array-contains", userId).get(),
        ]);

        const byId = new Map();

        for (const doc of ownedSnap.docs) {
            byId.set(doc.id, { id: doc.id, ...doc.data() });
        }

        for (const doc of sharedSnap.docs) {
            if (!byId.has(doc.id)) {
                byId.set(doc.id, { id: doc.id, ...doc.data() });
            }
        }

        return sortTasksDesc(Array.from(byId.values()));
    } catch (error) {
        console.error("Error fetching tasks by user:", error);
        throw error;
    }
};

/**
 * Determine a user's permission on a task document: 'owner' | 'edit' | 'view' | null
 */
const resolveTaskPermission = (taskData, userId) => {
    if (!taskData || !userId) return null;
    if (taskData.userId === userId) return "owner";

    const collabIds = Array.isArray(taskData.collaboratorIds) ? taskData.collaboratorIds : [];
    const sharedWith = Array.isArray(taskData.sharedWith) ? taskData.sharedWith : [];

    if (taskData.collaboratorPermissions && taskData.collaboratorPermissions[userId]) {
        const p = taskData.collaboratorPermissions[userId];
        if (p === "edit" || p === "view") return p;
    }

    const collabEntry = sharedWith.find((c) => c.userId === userId);
    if (collabEntry) {
        return collabEntry.permission === "edit" ? "edit" : "view";
    }

    if (collabIds.includes(userId)) {
        return "view";
    }

    return null;
};

const getTaskByIdRaw = async (taskId) => {
    const doc = await tasksCollection().doc(taskId).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() };
};

const getTaskById = async (taskId, userId) => {
    const doc = await tasksCollection().doc(taskId).get();

    if (!doc.exists) {
        return null;
    }

    const data = doc.data();
    const perm = resolveTaskPermission(data, userId);
    if (!perm) {
        return null;
    }

    return {
        id: doc.id,
        ...data
    };
};

const updateTask = async (taskId, userId, updateData, options = {}) => {
    const taskRef = tasksCollection().doc(taskId);
    const doc = await taskRef.get();

    if (!doc.exists) {
        return null;
    }

    const existing = doc.data();
    const perm = resolveTaskPermission(existing, userId);

    if (!perm) {
        return null;
    }

    if (perm === "view" && !options.bypassPermissionCheck) {
        return { __forbidden: true, reason: "You have View Only permission and cannot edit this task." };
    }

    // Optimistic concurrency / conflict check when caller sends expectedVersion
    const currentVersion = typeof existing.version === "number" ? existing.version : 1;
    if (
        options.expectedVersion !== undefined &&
        options.expectedVersion !== null &&
        Number(options.expectedVersion) !== currentVersion
    ) {
        return {
            __conflict: true,
            latestTask: { id: doc.id, ...existing },
            currentVersion,
        };
    }

    const nextVersion = currentVersion + 1;
    const payload = {
        ...updateData,
        version: nextVersion,
    };

    // Append activity item atomically using the already-loaded snapshot
    if (options.activityItem && typeof options.activityItem === "object" && typeof options.activityItem.action === "string") {
        const prevActivity = Array.isArray(existing.activity) ? existing.activity : [];
        const nowISO = updateData.lastUpdatedAt || new Date().toISOString();
        payload.activity = [
            {
                id: options.activityItem.id || `act-${Date.now()}`,
                actorId: userId,
                actorName: options.activityItem.actorName || updateData.lastUpdatedBy || "Collaborator",
                action: options.activityItem.action.slice(0, 200),
                timestamp: options.activityItem.timestamp || nowISO,
            },
            ...prevActivity,
        ].slice(0, 50);
    }

    // Strip ownership / sharing mutations if caller is a collaborator rather than owner
    if (perm !== "owner" && !options.allowSharingFields) {
        delete payload.userId;
        delete payload.ownerId;
        delete payload.ownerName;
        delete payload.ownerEmail;
        delete payload.collaboratorIds;
        delete payload.collaboratorPermissions;
        delete payload.sharedWith;
    }

    await taskRef.update(payload);

    return {
        id: taskId,
        ...existing,
        ...payload
    };
};

const updateTaskSharingFields = async (taskId, sharingUpdates) => {
    const taskRef = tasksCollection().doc(taskId);
    const doc = await taskRef.get();
    if (!doc.exists) return null;

    const existing = doc.data();
    const currentVersion = typeof existing.version === "number" ? existing.version : 1;
    const payload = {
        ...sharingUpdates,
        version: currentVersion + 1,
    };

    await taskRef.update(payload);
    return {
        id: taskId,
        ...existing,
        ...payload,
    };
};

const deleteTask = async (taskId, userId) => {
    const taskRef = tasksCollection().doc(taskId);
    const doc = await taskRef.get();

    if (!doc.exists) {
        return false;
    }

    const existing = doc.data();
    if (existing.userId !== userId) {
        const perm = resolveTaskPermission(existing, userId);
        if (perm) {
            return { __forbidden: true, reason: "Only the task owner can permanently delete this task." };
        }
        return false;
    }

    await taskRef.delete();
    return true;
};

module.exports = {
    createTask,
    getTasksByUser,
    getTaskById,
    getTaskByIdRaw,
    updateTask,
    updateTaskSharingFields,
    deleteTask,
    resolveTaskPermission
};
