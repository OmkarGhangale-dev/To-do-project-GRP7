const express = require("express");
const router = express.Router();

const shareController = require("../controllers/shareController");
const { authenticateUser } = require("../middlewares/authMiddleware");

// All sharing, invitation, and notification routes require authentication
router.use(authenticateUser);

// Registered user lookup by exact email
router.get("/lookup", shareController.lookupUserByEmail);

// Task collaboration invitations
router.post("/invite", shareController.sendInvitation);
router.get("/invitations", shareController.listInvitations);
router.post("/invitations/:id/accept", shareController.acceptInvitation);
router.post("/invitations/:id/decline", shareController.declineInvitation);
router.post("/invitations/:id/revoke", shareController.revokeInvitation);

// Collaborator permissions & access removal
router.put("/tasks/:taskId/collaborators/:userId", shareController.updateCollaboratorPermission);
router.delete("/tasks/:taskId/collaborators/:userId", shareController.removeCollaborator);

// Persistent notifications
router.get("/notifications", shareController.getNotifications);
router.put("/notifications/read-all", shareController.markAllNotificationsRead);
router.put("/notifications/:id/read", shareController.markNotificationRead);
router.delete("/notifications", shareController.clearNotifications);

// SMTP email delivery status & self-test
router.get("/email-status", shareController.getEmailStatus);
router.post("/test-email", shareController.sendTestEmail);

module.exports = router;
