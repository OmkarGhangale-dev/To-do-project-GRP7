const { auth } = require("../config/db");
const taskModel = require("../models/taskModel");
const userModel = require("../models/userModel");
const shareModel = require("../models/shareModel");
const emailService = require("../services/emailService");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_PERMISSIONS = ["view", "edit"];
const INVITATION_TTL_DAYS = 7;

/**
 * Look up a registered user by email in Firestore users collection first,
 * falling back to Firebase Authentication user record if profile wasn't synced yet.
 */
async function resolveRegisteredUserByEmail(rawEmail) {
    const cleanEmail = (rawEmail || "").toLowerCase().trim();
    if (!EMAIL_REGEX.test(cleanEmail)) return null;

    const fsUser = await userModel.getUserByEmail(cleanEmail);
    if (fsUser) {
        return {
            id: fsUser.id,
            name: fsUser.name || cleanEmail.split("@")[0],
            email: (fsUser.email || cleanEmail).toLowerCase().trim(),
            avatar:
                fsUser.avatar ||
                `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                    fsUser.name || cleanEmail
                )}`,
            department: fsUser.department || "Workspace",
        };
    }

    // Fallback to Firebase Auth record
    if (auth && typeof auth.getUserByEmail === "function") {
        try {
            const record = await auth.getUserByEmail(cleanEmail);
            if (record) {
                const displayName = record.displayName || cleanEmail.split("@")[0];
                return {
                    id: record.uid,
                    name: displayName,
                    email: (record.email || cleanEmail).toLowerCase().trim(),
                    avatar:
                        record.photoURL ||
                        `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                            displayName
                        )}`,
                    department: "Workspace",
                };
            }
        } catch (err) {
            if (err.code !== "auth/user-not-found") {
                console.warn("Firebase Auth lookup warning:", err.message);
            }
        }
    }

    return null;
}

function isInvitationExpired(inv) {
    if (!inv || !inv.expiresAt) return false;
    const expMs = new Date(inv.expiresAt).getTime();
    return !isNaN(expMs) && expMs < Date.now();
}

// ─── GET /api/shares/lookup?email=... ────────────────────────────────────────
const lookupUserByEmail = async (req, res, next) => {
    try {
        const cleanEmail = String(req.query.email || "").toLowerCase().trim();

        if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid email address.",
            });
        }

        if (cleanEmail === (req.user.email || "").toLowerCase().trim()) {
            return res.status(400).json({
                success: false,
                message: "You cannot invite yourself to your own task.",
            });
        }

        const user = await resolveRegisteredUserByEmail(cleanEmail);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: "No registered TaskFlow account found for this email address.",
            });
        }

        return res.status(200).json({
            success: true,
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

// ─── POST /api/shares/invite ─────────────────────────────────────────────────
const sendInvitation = async (req, res, next) => {
    try {
        const { taskId, recipientEmail, permission = "edit" } = req.body;

        if (!taskId || typeof taskId !== "string") {
            return res.status(400).json({
                success: false,
                message: "taskId is required.",
            });
        }

        const cleanEmail = String(recipientEmail || "").toLowerCase().trim();
        if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address.",
            });
        }

        if (!ALLOWED_PERMISSIONS.includes(permission)) {
            return res.status(400).json({
                success: false,
                message: "Permission must be 'view' or 'edit'.",
            });
        }

        const task = await taskModel.getTaskByIdRaw(taskId);
        if (!task) {
            return res.status(404).json({
                success: false,
                message: "Task not found.",
            });
        }

        if (task.userId !== req.user.uid) {
            return res.status(403).json({
                success: false,
                message: "Only the task owner can share this task or send invitations.",
            });
        }

        const recipient = await resolveRegisteredUserByEmail(cleanEmail);
        if (!recipient) {
            return res.status(404).json({
                success: false,
                message: `No registered TaskFlow user found with email "${cleanEmail}".`,
            });
        }

        if (recipient.id === req.user.uid || recipient.id === task.userId) {
            return res.status(400).json({
                success: false,
                message: "You cannot share a task with yourself.",
            });
        }

        const existingCollabIds = Array.isArray(task.collaboratorIds) ? task.collaboratorIds : [];
        const existingSharedWith = Array.isArray(task.sharedWith) ? task.sharedWith : [];
        if (
            existingCollabIds.includes(recipient.id) ||
            existingSharedWith.some((c) => c.userId === recipient.id || (c.email || "").toLowerCase() === cleanEmail)
        ) {
            return res.status(409).json({
                success: false,
                message: `${recipient.name} already has access to this task.`,
            });
        }

        const existingPending = await shareModel.findPendingInvitation(taskId, cleanEmail);
        if (existingPending) {
            if (!isInvitationExpired(existingPending)) {
                return res.status(409).json({
                    success: false,
                    message: `An invitation is already pending for ${cleanEmail}.`,
                });
            }
            // Mark expired so user can re-invite
            await shareModel.updateInvitation(existingPending.id, {
                status: "expired",
                updatedAt: new Date().toISOString(),
            });
        }

        // Resolve owner display info
        const ownerProfile = await userModel.getUserById(req.user.uid).catch(() => null);
        const ownerName =
            ownerProfile?.name ||
            task.ownerName ||
            (req.user.email ? req.user.email.split("@")[0] : "Task Owner");
        const ownerEmail = (ownerProfile?.email || req.user.email || task.ownerEmail || "").toLowerCase().trim();

        const nowISO = new Date().toISOString();
        const expiresAtISO = new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000).toISOString();

        const invData = {
            taskId,
            taskTitle: task.title || "Untitled Task",
            taskDescription: (task.description || "").slice(0, 240),
            taskPriority: task.priority || "Medium",
            taskDueDate: task.dueDate || null,
            ownerId: req.user.uid,
            ownerName,
            ownerEmail,
            inviteeId: recipient.id,
            inviteeEmail: recipient.email,
            inviteeName: recipient.name,
            inviteeAvatar: recipient.avatar,
            permission,
            status: "pending",
            emailDeliveryStatus: "pending",
            createdAt: nowISO,
            updatedAt: nowISO,
            expiresAt: expiresAtISO,
            respondedAt: null,
        };

        const invitation = await shareModel.createInvitation(invData);

        // Attempt direct server-side SMTP delivery if configured in backend/.env
        let emailResult = { status: "skipped" };
        try {
            emailResult = await emailService.sendTaskInvitationEmail(invitation);
            if (emailResult.status && emailResult.status !== "pending") {
                await shareModel.updateInvitation(invitation.id, {
                    emailDeliveryStatus: emailResult.status,
                    updatedAt: new Date().toISOString(),
                });
                invitation.emailDeliveryStatus = emailResult.status;
            }
        } catch (mailErr) {
            console.warn("Email service warning:", mailErr.message);
        }

        const permLabel = permission === "edit" ? "Can Edit" : "View Only";

        // Create real-time in-app notification for the invited user
        await shareModel.createNotification({
            recipientId: recipient.id,
            type: "invitation",
            title: "Task Collaboration Invitation",
            message: `${ownerName} (${ownerEmail}) invited you to collaborate on "${task.title}" with ${permLabel} access.`,
            taskId,
            invitationId: invitation.id,
            actorName: ownerName,
            read: false,
            timestamp: nowISO,
            createdAt: nowISO,
        });

        // Append task activity log
        const prevActivity = Array.isArray(task.activity) ? task.activity : [];
        await taskModel.updateTaskSharingFields(taskId, {
            activity: [
                {
                    id: `act-${Date.now()}`,
                    actorId: req.user.uid,
                    actorName: ownerName,
                    action: `invited ${recipient.name} (${recipient.email}) as ${permLabel}.`,
                    timestamp: nowISO,
                },
                ...prevActivity,
            ].slice(0, 50),
            lastUpdatedBy: ownerName,
            lastUpdatedAt: nowISO,
        });

        const deliveryNote =
            emailResult.status === "sent"
                ? `Email & in-app invitation sent to ${recipient.email}.`
                : `In-app invitation sent to ${recipient.email} (configure backend SMTP to also deliver external emails).`;

        return res.status(201).json({
            success: true,
            message: deliveryNote,
            data: invitation,
        });
    } catch (error) {
        next(error);
    }
};

// ─── GET /api/shares/invitations ─────────────────────────────────────────────
const listInvitations = async (req, res, next) => {
    try {
        const [incomingRaw, outgoingRaw] = await Promise.all([
            shareModel.getInvitationsForInvitee(req.user.uid, req.user.email),
            shareModel.getInvitationsByOwner(req.user.uid),
        ]);

        // Reflect expiry cleanly without failing reads
        const normalize = (inv) => {
            if (inv.status === "pending" && isInvitationExpired(inv)) {
                return { ...inv, status: "expired" };
            }
            return inv;
        };

        return res.status(200).json({
            success: true,
            data: {
                incoming: incomingRaw.map(normalize),
                outgoing: outgoingRaw.map(normalize),
            },
        });
    } catch (error) {
        next(error);
    }
};

// ─── POST /api/shares/invitations/:id/accept ─────────────────────────────────
const acceptInvitation = async (req, res, next) => {
    try {
        const inv = await shareModel.getInvitationById(req.params.id);
        if (!inv) {
            return res.status(404).json({
                success: false,
                message: "Invitation not found.",
            });
        }

        const callerEmail = (req.user.email || "").toLowerCase().trim();
        const isInvitee =
            inv.inviteeId === req.user.uid ||
            (callerEmail && (inv.inviteeEmail || "").toLowerCase().trim() === callerEmail);

        if (!isInvitee) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to accept this invitation.",
            });
        }

        if (inv.status === "revoked") {
            return res.status(410).json({
                success: false,
                message: "This invitation has been revoked by the task owner.",
            });
        }
        if (inv.status === "declined") {
            return res.status(400).json({
                success: false,
                message: "This invitation was already declined.",
            });
        }
        if (inv.status === "accepted") {
            return res.status(409).json({
                success: false,
                message: "You have already accepted this invitation.",
            });
        }
        if (inv.status === "expired" || isInvitationExpired(inv)) {
            await shareModel.updateInvitation(inv.id, {
                status: "expired",
                updatedAt: new Date().toISOString(),
            });
            return res.status(410).json({
                success: false,
                message: "This invitation has expired. Please ask the task owner for a new invitation.",
            });
        }

        const task = await taskModel.getTaskByIdRaw(inv.taskId);
        if (!task) {
            return res.status(404).json({
                success: false,
                message: "The shared task no longer exists.",
            });
        }

        const nowISO = new Date().toISOString();
        const collabProfile = await userModel.getUserById(req.user.uid).catch(() => null);
        const collabName = collabProfile?.name || inv.inviteeName || (callerEmail ? callerEmail.split("@")[0] : "Collaborator");
        const collabEmail = (collabProfile?.email || callerEmail || inv.inviteeEmail || "").toLowerCase().trim();
        const collabAvatar =
            collabProfile?.avatar ||
            inv.inviteeAvatar ||
            `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(collabName)}`;

        const existingIds = Array.isArray(task.collaboratorIds) ? task.collaboratorIds : [];
        const nextCollabIds = existingIds.includes(req.user.uid)
            ? existingIds
            : [...existingIds, req.user.uid];

        const nextPerms = {
            ...(task.collaboratorPermissions || {}),
            [req.user.uid]: inv.permission === "edit" ? "edit" : "view",
        };

        const existingSharedWith = Array.isArray(task.sharedWith) ? task.sharedWith : [];
        const filteredSharedWith = existingSharedWith.filter((c) => c.userId !== req.user.uid);
        const nextSharedWith = [
            ...filteredSharedWith,
            {
                userId: req.user.uid,
                name: collabName,
                email: collabEmail,
                avatar: collabAvatar,
                permission: inv.permission === "edit" ? "edit" : "view",
                sharedAt: nowISO,
            },
        ];

        const prevActivity = Array.isArray(task.activity) ? task.activity : [];
        const updatedTask = await taskModel.updateTaskSharingFields(task.id, {
            collaboratorIds: nextCollabIds,
            collaboratorPermissions: nextPerms,
            sharedWith: nextSharedWith,
            lastUpdatedBy: collabName,
            lastUpdatedAt: nowISO,
            activity: [
                {
                    id: `act-${Date.now()}`,
                    actorId: req.user.uid,
                    actorName: collabName,
                    action: "accepted the collaboration invitation.",
                    timestamp: nowISO,
                },
                ...prevActivity,
            ].slice(0, 50),
        });

        const updatedInv = await shareModel.updateInvitation(inv.id, {
            status: "accepted",
            inviteeId: req.user.uid,
            respondedAt: nowISO,
            updatedAt: nowISO,
        });

        await shareModel.createNotification({
            recipientId: inv.ownerId,
            type: "invitation_accepted",
            title: "Invitation Accepted",
            message: `${collabName} (${collabEmail}) accepted your invitation to collaborate on "${inv.taskTitle}".`,
            taskId: inv.taskId,
            invitationId: inv.id,
            actorName: collabName,
            read: false,
            timestamp: nowISO,
            createdAt: nowISO,
        });

        return res.status(200).json({
            success: true,
            message: `Joined "${inv.taskTitle}" as a collaborator.`,
            data: { invitation: updatedInv, task: updatedTask },
        });
    } catch (error) {
        next(error);
    }
};

// ─── POST /api/shares/invitations/:id/decline ────────────────────────────────
const declineInvitation = async (req, res, next) => {
    try {
        const inv = await shareModel.getInvitationById(req.params.id);
        if (!inv) {
            return res.status(404).json({
                success: false,
                message: "Invitation not found.",
            });
        }

        const callerEmail = (req.user.email || "").toLowerCase().trim();
        const isInvitee =
            inv.inviteeId === req.user.uid ||
            (callerEmail && (inv.inviteeEmail || "").toLowerCase().trim() === callerEmail);

        if (!isInvitee) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to decline this invitation.",
            });
        }

        if (inv.status !== "pending") {
            return res.status(400).json({
                success: false,
                message: `Cannot decline an invitation that is already ${inv.status}.`,
            });
        }

        const nowISO = new Date().toISOString();
        const updatedInv = await shareModel.updateInvitation(inv.id, {
            status: "declined",
            respondedAt: nowISO,
            updatedAt: nowISO,
        });

        await shareModel.createNotification({
            recipientId: inv.ownerId,
            type: "invitation_declined",
            title: "Invitation Declined",
            message: `${inv.inviteeName || inv.inviteeEmail} declined the collaboration invitation for "${inv.taskTitle}".`,
            taskId: inv.taskId,
            invitationId: inv.id,
            actorName: inv.inviteeName || inv.inviteeEmail,
            read: false,
            timestamp: nowISO,
            createdAt: nowISO,
        });

        return res.status(200).json({
            success: true,
            message: "Invitation declined.",
            data: updatedInv,
        });
    } catch (error) {
        next(error);
    }
};

// ─── POST /api/shares/invitations/:id/revoke ─────────────────────────────────
const revokeInvitation = async (req, res, next) => {
    try {
        const inv = await shareModel.getInvitationById(req.params.id);
        if (!inv) {
            return res.status(404).json({
                success: false,
                message: "Invitation not found.",
            });
        }

        if (inv.ownerId !== req.user.uid) {
            return res.status(403).json({
                success: false,
                message: "Only the task owner can revoke this invitation.",
            });
        }

        if (inv.status === "revoked") {
            return res.status(400).json({
                success: false,
                message: "Invitation is already revoked.",
            });
        }

        const nowISO = new Date().toISOString();
        const updatedInv = await shareModel.updateInvitation(inv.id, {
            status: "revoked",
            respondedAt: nowISO,
            updatedAt: nowISO,
        });

        if (inv.inviteeId) {
            await shareModel.createNotification({
                recipientId: inv.inviteeId,
                type: "invitation_revoked",
                title: "Invitation Revoked",
                message: `${inv.ownerName} revoked the collaboration invitation for "${inv.taskTitle}".`,
                taskId: inv.taskId,
                invitationId: inv.id,
                actorName: inv.ownerName,
                read: false,
                timestamp: nowISO,
                createdAt: nowISO,
            });
        }

        return res.status(200).json({
            success: true,
            message: "Invitation revoked.",
            data: updatedInv,
        });
    } catch (error) {
        next(error);
    }
};

// ─── PUT /api/shares/tasks/:taskId/collaborators/:userId ─────────────────────
const updateCollaboratorPermission = async (req, res, next) => {
    try {
        const { taskId, userId } = req.params;
        const { permission } = req.body;

        if (!ALLOWED_PERMISSIONS.includes(permission)) {
            return res.status(400).json({
                success: false,
                message: "Permission must be 'view' or 'edit'.",
            });
        }

        const task = await taskModel.getTaskByIdRaw(taskId);
        if (!task) {
            return res.status(404).json({ success: false, message: "Task not found." });
        }

        if (task.userId !== req.user.uid) {
            return res.status(403).json({
                success: false,
                message: "Only the task owner can change collaborator permissions.",
            });
        }

        const existingSharedWith = Array.isArray(task.sharedWith) ? task.sharedWith : [];
        const targetCollab = existingSharedWith.find((c) => c.userId === userId);
        if (!targetCollab) {
            return res.status(404).json({
                success: false,
                message: "Collaborator not found on this task.",
            });
        }

        const nowISO = new Date().toISOString();
        const permLabel = permission === "edit" ? "Can Edit" : "View Only";
        const actorName = task.ownerName || (req.user.email ? req.user.email.split("@")[0] : "Owner");

        const nextSharedWith = existingSharedWith.map((c) =>
            c.userId === userId ? { ...c, permission } : c
        );
        const nextPerms = {
            ...(task.collaboratorPermissions || {}),
            [userId]: permission,
        };
        const prevActivity = Array.isArray(task.activity) ? task.activity : [];

        const updatedTask = await taskModel.updateTaskSharingFields(taskId, {
            collaboratorPermissions: nextPerms,
            sharedWith: nextSharedWith,
            lastUpdatedBy: actorName,
            lastUpdatedAt: nowISO,
            activity: [
                {
                    id: `act-${Date.now()}`,
                    actorId: req.user.uid,
                    actorName,
                    action: `changed ${targetCollab.name}'s permission to ${permLabel}.`,
                    timestamp: nowISO,
                },
                ...prevActivity,
            ].slice(0, 50),
        });

        return res.status(200).json({
            success: true,
            message: `${targetCollab.name}'s permission updated to ${permLabel}.`,
            data: updatedTask,
        });
    } catch (error) {
        next(error);
    }
};

// ─── DELETE /api/shares/tasks/:taskId/collaborators/:userId ──────────────────
const removeCollaborator = async (req, res, next) => {
    try {
        const { taskId, userId } = req.params;

        const task = await taskModel.getTaskByIdRaw(taskId);
        if (!task) {
            return res.status(404).json({ success: false, message: "Task not found." });
        }

        // Owner can remove anyone; collaborator can also leave a task themselves
        const isOwner = task.userId === req.user.uid;
        const isSelfLeaving = userId === req.user.uid;
        if (!isOwner && !isSelfLeaving) {
            return res.status(403).json({
                success: false,
                message: "Only the task owner can remove collaborators.",
            });
        }

        const existingIds = Array.isArray(task.collaboratorIds) ? task.collaboratorIds : [];
        const existingSharedWith = Array.isArray(task.sharedWith) ? task.sharedWith : [];
        const targetCollab = existingSharedWith.find((c) => c.userId === userId);

        if (!existingIds.includes(userId) && !targetCollab) {
            return res.status(404).json({
                success: false,
                message: "Collaborator not found on this task.",
            });
        }

        const nowISO = new Date().toISOString();
        const actorName = isOwner
            ? task.ownerName || (req.user.email ? req.user.email.split("@")[0] : "Owner")
            : targetCollab?.name || "Collaborator";

        const nextCollabIds = existingIds.filter((id) => id !== userId);
        const nextSharedWith = existingSharedWith.filter((c) => c.userId !== userId);
        const nextPerms = { ...(task.collaboratorPermissions || {}) };
        delete nextPerms[userId];

        const prevActivity = Array.isArray(task.activity) ? task.activity : [];
        const updatedTask = await taskModel.updateTaskSharingFields(taskId, {
            collaboratorIds: nextCollabIds,
            collaboratorPermissions: nextPerms,
            sharedWith: nextSharedWith,
            lastUpdatedBy: actorName,
            lastUpdatedAt: nowISO,
            activity: [
                {
                    id: `act-${Date.now()}`,
                    actorId: req.user.uid,
                    actorName,
                    action: isOwner
                        ? `stopped sharing this task with ${targetCollab?.name || "collaborator"}.`
                        : "left the shared task.",
                    timestamp: nowISO,
                },
                ...prevActivity,
            ].slice(0, 50),
        });

        // Mark any previously accepted invitation for this user/task as revoked
        const taskInvs = await shareModel.getInvitationsByTask(taskId);
        await Promise.all(
            taskInvs
                .filter((i) => i.inviteeId === userId && i.status === "accepted")
                .map((i) =>
                    shareModel.updateInvitation(i.id, { status: "revoked", updatedAt: nowISO })
                )
        );

        if (isOwner) {
            await shareModel.createNotification({
                recipientId: userId,
                type: "invitation_revoked",
                title: "Shared Task Access Removed",
                message: `${actorName} removed your access to "${task.title}".`,
                taskId,
                invitationId: null,
                actorName,
                read: false,
                timestamp: nowISO,
                createdAt: nowISO,
            });
        }

        return res.status(200).json({
            success: true,
            message: isOwner ? "Collaborator access revoked." : "You left the shared task.",
            data: updatedTask,
        });
    } catch (error) {
        next(error);
    }
};

// ─── Notifications Endpoints ─────────────────────────────────────────────────

const getNotifications = async (req, res, next) => {
    try {
        const items = await shareModel.getNotificationsForUser(req.user.uid);
        return res.status(200).json({ success: true, data: items });
    } catch (error) {
        next(error);
    }
};

const markNotificationRead = async (req, res, next) => {
    try {
        const updated = await shareModel.markNotificationRead(req.params.id, req.user.uid);
        if (!updated) {
            return res.status(404).json({ success: false, message: "Notification not found." });
        }
        return res.status(200).json({ success: true, data: updated });
    } catch (error) {
        next(error);
    }
};

const markAllNotificationsRead = async (req, res, next) => {
    try {
        await shareModel.markAllNotificationsRead(req.user.uid);
        return res.status(200).json({ success: true, message: "All notifications marked as read." });
    } catch (error) {
        next(error);
    }
};

const clearNotifications = async (req, res, next) => {
    try {
        await shareModel.clearNotificationsForUser(req.user.uid);
        return res.status(200).json({ success: true, message: "Notifications cleared." });
    } catch (error) {
        next(error);
    }
};

// ─── SMTP Status & Test Delivery ─────────────────────────────────────────────

const getEmailStatus = async (req, res) => {
    const cfg = emailService.getSmtpConfig();
    return res.status(200).json({
        success: true,
        data: {
            configured: emailService.isSmtpConfigured(),
            host: cfg.host || null,
            port: cfg.port,
            secure: cfg.secure,
            from: cfg.from || null,
        },
    });
};

const sendTestEmail = async (req, res) => {
    try {
        if (!emailService.isSmtpConfigured()) {
            return res.status(400).json({
                success: false,
                message:
                    "SMTP is not configured on the server. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in backend/.env.",
            });
        }
        const targetEmail = (req.body?.email || req.user?.email || "").trim().toLowerCase();
        if (!targetEmail || !EMAIL_REGEX.test(targetEmail)) {
            return res.status(400).json({
                success: false,
                message: "A valid recipient email address is required.",
            });
        }
        const result = await emailService.sendSmtpTestEmail(targetEmail);
        return res.status(200).json({
            success: true,
            message: `Test email delivered to ${targetEmail}.`,
            data: result,
        });
    } catch (err) {
        return res.status(502).json({
            success: false,
            message: err.message || "SMTP test email failed.",
        });
    }
};

module.exports = {
    lookupUserByEmail,
    sendInvitation,
    listInvitations,
    acceptInvitation,
    declineInvitation,
    revokeInvitation,
    updateCollaboratorPermission,
    removeCollaborator,
    getNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    clearNotifications,
    getEmailStatus,
    sendTestEmail,
};
