const { db } = require("../config/db");

const subtasksCollection = () => db.collection("subtasks");

const toTimeMs = (val) => {
    if (!val) return 0;
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val._seconds === "number") return val._seconds * 1000;
    return new Date(val).getTime() || 0;
};

const createSubtask = async (subtaskData) => {
    const docRef = await subtasksCollection().add(subtaskData);
    return {
        id: docRef.id,
        ...subtaskData
    };
};

const createSubtasksBulk = async (items) => {
    const created = [];
    for (const item of items) {
        const docRef = await subtasksCollection().add(item);
        created.push({
            id: docRef.id,
            ...item
        });
    }
    return created;
};

const getSubtasksByTask = async (taskId, userId) => {
    const snapshot = await subtasksCollection()
        .where("taskId", "==", taskId)
        .where("userId", "==", userId)
        .get();

    const subtasks = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data()
    }));

    subtasks.sort((a, b) => {
        const orderA = typeof a.order === "number" ? a.order : 0;
        const orderB = typeof b.order === "number" ? b.order : 0;
        if (orderA !== orderB) return orderA - orderB;
        return toTimeMs(a.createdAt) - toTimeMs(b.createdAt);
    });

    return subtasks;
};

const getSubtasksSummaryByUser = async (userId) => {
    try {
        const snapshot = await subtasksCollection()
            .where("userId", "==", userId)
            .get();

        const summary = {};
        if (!snapshot || !Array.isArray(snapshot.docs)) return summary;

        snapshot.docs.forEach((doc) => {
            const data = typeof doc.data === "function" ? doc.data() : null;
            if (!data || !data.taskId) return;
            if (!summary[data.taskId]) {
                summary[data.taskId] = { total: 0, completed: 0 };
            }
            summary[data.taskId].total += 1;
            if (data.completed) {
                summary[data.taskId].completed += 1;
            }
        });
        return summary;
    } catch {
        return {};
    }
};

const getSubtaskById = async (subtaskId, userId) => {
    const doc = await subtasksCollection().doc(subtaskId).get();

    if (!doc.exists || doc.data().userId !== userId) {
        return null;
    }

    return {
        id: doc.id,
        ...doc.data()
    };
};

const updateSubtask = async (subtaskId, userId, updateData) => {
    const ref = subtasksCollection().doc(subtaskId);
    const doc = await ref.get();

    if (!doc.exists || doc.data().userId !== userId) {
        return null;
    }

    await ref.update(updateData);

    return {
        id: subtaskId,
        ...doc.data(),
        ...updateData
    };
};

const deleteSubtask = async (subtaskId, userId) => {
    const ref = subtasksCollection().doc(subtaskId);
    const doc = await ref.get();

    if (!doc.exists || doc.data().userId !== userId) {
        return false;
    }

    await ref.delete();
    return true;
};

const deleteSubtasksByTask = async (taskId, userId) => {
    try {
        const snapshot = await subtasksCollection()
            .where("taskId", "==", taskId)
            .where("userId", "==", userId)
            .get();

        if (!snapshot || !Array.isArray(snapshot.docs)) return 0;

        let count = 0;
        for (const doc of snapshot.docs) {
            await subtasksCollection().doc(doc.id).delete();
            count += 1;
        }
        return count;
    } catch {
        return 0;
    }
};

module.exports = {
    createSubtask,
    createSubtasksBulk,
    getSubtasksByTask,
    getSubtasksSummaryByUser,
    getSubtaskById,
    updateSubtask,
    deleteSubtask,
    deleteSubtasksByTask
};
