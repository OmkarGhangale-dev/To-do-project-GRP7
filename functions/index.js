/**
 * Firebase Cloud Functions for TaskFlow
 *
 * Trigger: taskInvitations/{invitationId} onCreate
 * Sends a real collaboration invitation email to the invited user when SMTP is configured.
 * Credentials are read strictly from server-side Cloud Function environment variables / secrets.
 */

const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");
const nodemailer = require("nodemailer");

if (!admin.apps.length) {
  admin.initializeApp();
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

exports.onTaskInvitationCreated = onDocumentCreated(
  "taskInvitations/{invitationId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const invitation = snap.data();
    const invitationId = event.params.invitationId;

    if (!invitation || invitation.status !== "pending" || !invitation.inviteeEmail) {
      return;
    }

    // Avoid duplicate emails if the Express backend already delivered via SMTP
    if (invitation.emailDeliveryStatus === "sent") {
      logger.info("Invitation email already sent by Express backend; skipping duplicate.", {
        invitationId,
      });
      return;
    }

    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    const smtpSecure = process.env.SMTP_SECURE === "true" || smtpPort === 465;
    const smtpFrom = process.env.SMTP_FROM || `TaskFlow <${smtpUser}>`;
    const appUrl = process.env.APP_URL || "http://localhost:3000";

    if (!smtpHost || !smtpUser || !smtpPass) {
      logger.info("SMTP not configured; skipping outbound email delivery.", {
        invitationId,
        inviteeEmail: invitation.inviteeEmail,
      });
      await snap.ref.update({
        emailDeliveryStatus: "skipped",
        emailDeliveryNote: "SMTP credentials not configured; delivered in-app only.",
      });
      return;
    }

    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      const permLabel = invitation.permission === "edit" ? "Can Edit" : "View Only";
      const safeTitle = escapeHtml(invitation.taskTitle || "Shared Task");
      const safeOwner = escapeHtml(invitation.ownerName || "A TaskFlow member");
      const safeOwnerEmail = escapeHtml(invitation.ownerEmail || "");
      const safeDesc = escapeHtml(invitation.taskDescription || "");

      const subject = `${invitation.ownerName || "Someone"} shared a task with you on TaskFlow: "${invitation.taskTitle || "Task"}"`;

      const textBody = [
        `Hello ${invitation.inviteeName || invitation.inviteeEmail},`,
        "",
        `${invitation.ownerName || "A TaskFlow user"} (${invitation.ownerEmail || ""}) invited you to collaborate on the task "${invitation.taskTitle}" with "${permLabel}" permission.`,
        invitation.taskDueDate ? `Due date: ${invitation.taskDueDate}` : "",
        "",
        `Open TaskFlow and visit "Shared With Me" or "Notification Centre" to accept or decline this invitation:`,
        appUrl,
        "",
        "— TaskFlow",
      ]
        .filter(Boolean)
        .join("\n");

      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; color: #1e293b;">
          <h2 style="margin: 0 0 8px; font-size: 18px; color: #0f172a;">Task Collaboration Invitation</h2>
          <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">
            <strong>${safeOwner}</strong> (${safeOwnerEmail}) invited you to collaborate on a task in TaskFlow.
          </p>
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin-bottom: 18px;">
            <div style="font-weight: 700; font-size: 15px; color: #0f172a;">${safeTitle}</div>
            ${safeDesc ? `<p style="margin: 6px 0 0; font-size: 13px; color: #64748b;">${safeDesc}</p>` : ""}
            <div style="margin-top: 10px; font-size: 12px; color: #334155;">
              Access level: <strong>${permLabel}</strong>
            </div>
          </div>
          <a href="${escapeHtml(appUrl)}" style="display: inline-block; padding: 10px 18px; background: #5D87FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">
            Open TaskFlow
          </a>
          <p style="margin: 18px 0 0; font-size: 12px; color: #94a3b8;">
            Go to <strong>Shared With Me</strong> or <strong>Notification Centre</strong> after signing in to accept or decline.
          </p>
        </div>
      `;

      await transporter.sendMail({
        from: smtpFrom,
        to: invitation.inviteeEmail,
        subject,
        text: textBody,
        html: htmlBody,
      });

      await snap.ref.update({
        emailDeliveryStatus: "sent",
        emailSentAt: new Date().toISOString(),
      });
      logger.info("Invitation email sent successfully.", {
        invitationId,
        to: invitation.inviteeEmail,
      });
    } catch (err) {
      logger.error("Failed to send invitation email:", err);
      await snap.ref.update({
        emailDeliveryStatus: "failed",
        emailDeliveryError: err.message || "Email delivery failed",
      });
    }
  }
);
