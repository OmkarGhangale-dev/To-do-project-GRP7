const { db } = require("../config/db");

const invitationsCollection = () => db.collection("taskInvitations");
const notificationsCollection = () => db.collection("notifications");

const createInvitation = async (data) => {
    const docRef = await invitationsCollection().add(data);
    return { id: docRef.id, ...data };
};

const getInvitationById = async (invitationId) => {
    const doc = await invitationsCollection().doc(invitationId).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() };
};

const findPendingInvitation = async (taskId, inviteeEmail) => {
    const cleanEmail = (inviteeEmail || "").toLowerCase().trim();
    const snapshot = await invitationsCollection()
        .where("taskId", "==", taskId)
        .get();

    for (const doc of snapshot.docs) {
        const d = doc.data();
        if (
            (d.inviteeEmail || "").toLowerCase().trim() === cleanEmail &&
            d.status === "pending"
        ) {
            return { id: doc.id, ...d };
        }
    }
    return null;
};

const getInvitationsForInvitee = async (inviteeId, inviteeEmail) => {
    const cleanEmail = (inviteeEmail || "").toLowerCase().trim();
    const queries = [invitationsCollection().where("inviteeId", "==", inviteeId).get()];
    if (cleanEmail) {
        queries.push(invitationsCollection().where("inviteeEmail", "==", cleanEmail).get());
    }

    const snapshots = await Promise.all(queries);
    const byId = new Map();
    for (const snap of snapshots) {
        for (const doc of snap.docs) {
            if (!byId.has(doc.id)) {
                byId.set(doc.id, { id: doc.id, ...doc.data() });
            }
        }
    }

    return Array.from(byId.values()).sort((a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
};

const getInvitationsByOwner = async (ownerId) => {
    const snapshot = await invitationsCollection()
        .where("ownerId", "==", ownerId)
        .get();

    return snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
};

const getInvitationsByTask = async (taskId) => {
    const snapshot = await invitationsCollection()
        .where("taskId", "==", taskId)
        .get();

    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};

const updateInvitation = async (invitationId, updates) => {
    const ref = invitationsCollection().doc(invitationId);
    const doc = await ref.get();
    if (!doc.exists) return null;

    await ref.update(updates);
    return { id: doc.id, ...doc.data(), ...updates };
};

// ─── Notifications Collection ────────────────────────────────────────────────

const createNotification = async (data) => {
    const docRef = await notificationsCollection().add(data);
    return { id: docRef.id, ...data };
};

const getNotificationsForUser = async (recipientId) => {
    const snapshot = await notificationsCollection()
        .where("recipientId", "==", recipientId)
        .get();

    return snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) =>
            String(b.timestamp || b.createdAt || "").localeCompare(
                String(a.timestamp || a.createdAt || "")
            )
        );
};

const markNotificationRead = async (notificationId, recipientId) => {
    const ref = notificationsCollection().doc(notificationId);
    const doc = await ref.get();
    if (!doc.exists || doc.data().recipientId !== recipientId) return null;

    await ref.update({ read: true });
    return { id: doc.id, ...doc.data(), read: true };
};

const markAllNotificationsRead = async (recipientId) => {
    const snapshot = await notificationsCollection()
        .where("recipientId", "==", recipientId)
        .get();

    const batchUpdates = [];
    for (const doc of snapshot.docs) {
        if (!doc.data().read) {
            batchUpdates.push(doc.ref.update({ read: true }));
        }
    }
    await Promise.all(batchUpdates);
    return batchUpdates.length;
};

const clearNotificationsForUser = async (recipientId) => {
    const snapshot = await notificationsCollection()
        .where("recipientId", "==", recipientId)
        .get();

    await Promise.all(snapshot.docs.map((doc) => doc.ref.delete()));
    return snapshot.docs.length;
};

module.exports = {
    createInvitation,
    getInvitationById,
    findPendingInvitation,
    getInvitationsForInvitee,
    getInvitationsByOwner,
    getInvitationsByTask,
    updateInvitation,
    createNotification,
    getNotificationsForUser,
    markNotificationRead,
    markAllNotificationsRead,
    clearNotificationsForUser,
};
