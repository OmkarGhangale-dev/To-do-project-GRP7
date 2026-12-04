/**
 * emailService.js
 * Server-side SMTP email delivery for task sharing invitations using Nodemailer.
 * Works directly on Firebase Spark (Free) plan without requiring Blaze Cloud Functions.
 * Never logs or exposes SMTP credentials.
 */

const nodemailer = require("nodemailer");

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getSmtpConfig() {
    const host = (process.env.SMTP_HOST || "").trim();
    const user = (process.env.SMTP_USER || "").trim();
    const pass = (process.env.SMTP_PASS || "").trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const secure =
        process.env.SMTP_SECURE === "true" ||
        process.env.SMTP_SECURE === "1" ||
        port === 465;
    const from = (process.env.SMTP_FROM || "").trim() || (user ? `TaskFlow <${user}>` : "");
    const appUrl = (process.env.APP_URL || process.env.CORS_ORIGIN || "http://localhost:3000").trim();

    return { host, user, pass, port, secure, from, appUrl };
}

function isSmtpConfigured() {
    const { host, user, pass } = getSmtpConfig();
    return Boolean(host && user && pass);
}

function createTransporter() {
    const { host, user, pass, port, secure } = getSmtpConfig();
    return nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
    });
}

/**
 * Sends a collaboration invitation email.
 * Never throws; returns { status: 'sent' | 'skipped' | 'failed', messageId?, error? }.
 */
async function sendTaskInvitationEmail(invitation) {
    if (!invitation || !invitation.inviteeEmail) {
        return { status: "skipped", reason: "No recipient email address." };
    }

    if (!isSmtpConfigured()) {
        return {
            status: "skipped",
            reason: "SMTP environment variables (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured.",
        };
    }

    const { from, appUrl } = getSmtpConfig();

    try {
        const transporter = createTransporter();
        const permLabel = invitation.permission === "edit" ? "Can Edit" : "View Only";
        const ownerName = invitation.ownerName || "A TaskFlow member";
        const ownerEmail = invitation.ownerEmail || "";
        const taskTitle = invitation.taskTitle || "Shared Task";
        const safeTitle = escapeHtml(taskTitle);
        const safeOwner = escapeHtml(ownerName);
        const safeOwnerEmail = escapeHtml(ownerEmail);
        const safeDesc = escapeHtml(invitation.taskDescription || "");
        const safeAppUrl = escapeHtml(appUrl);

        const subject = `${ownerName} invited you to collaborate on "${taskTitle}" — TaskFlow`;

        const text = [
            `Hello ${invitation.inviteeName || invitation.inviteeEmail},`,
            "",
            `${ownerName} (${ownerEmail}) has invited you to collaborate on the task "${taskTitle}" in TaskFlow.`,
            `Access Level: ${permLabel}`,
            invitation.taskDueDate ? `Due Date: ${invitation.taskDueDate}` : "",
            "",
            `Sign in to TaskFlow and open "Shared With Me" or "Notification Centre" to accept or decline this invitation:`,
            appUrl,
            "",
            "— TaskFlow Smart AI Task Manager",
        ]
            .filter(Boolean)
            .join("\n");

        const html = `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; color: #1e293b; background: #ffffff;">
            <h2 style="margin: 0 0 8px; font-size: 18px; color: #0f172a;">Task Collaboration Invitation</h2>
            <p style="margin: 0 0 16px; font-size: 14px; color: #475569; line-height: 1.5;">
              <strong>${safeOwner}</strong> (${safeOwnerEmail}) invited you to collaborate on a task in TaskFlow.
            </p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin-bottom: 18px;">
              <div style="font-weight: 700; font-size: 15px; color: #0f172a;">${safeTitle}</div>
              ${safeDesc ? `<p style="margin: 6px 0 0; font-size: 13px; color: #64748b;">${safeDesc}</p>` : ""}
              <div style="margin-top: 10px; font-size: 12px; color: #334155;">
                Permission Level: <strong>${permLabel}</strong>
              </div>
            </div>
            <a href="${safeAppUrl}" style="display: inline-block; padding: 10px 18px; background: #5D87FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">
              Open TaskFlow Workspace
            </a>
            <p style="margin: 18px 0 0; font-size: 12px; color: #94a3b8;">
              Open <strong>Shared With Me</strong> or <strong>Notification Centre</strong> after signing in to accept or decline.
            </p>
          </div>
        `;

        const info = await transporter.sendMail({
            from,
            to: invitation.inviteeEmail,
            subject,
            text,
            html,
        });

        return { status: "sent", messageId: info.messageId };
    } catch (err) {
        console.warn("SMTP invitation delivery failed:", err.message);
        return { status: "failed", error: err.message };
    }
}

/**
 * Verifies SMTP connection and sends a test message to verify configuration.
 */
async function sendSmtpTestEmail(recipientEmail) {
    if (!isSmtpConfigured()) {
        throw new Error(
            "SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in backend/.env."
        );
    }
    const { from } = getSmtpConfig();
    const transporter = createTransporter();
    await transporter.verify();

    const info = await transporter.sendMail({
        from,
        to: recipientEmail,
        subject: "TaskFlow SMTP Test — Email Delivery Working",
        text: "Your TaskFlow backend SMTP configuration is verified and working properly for task-sharing invitations.",
    });

    return { messageId: info.messageId };
}

module.exports = {
    isSmtpConfigured,
    getSmtpConfig: () => {
        const cfg = getSmtpConfig();
        return {
            configured: isSmtpConfigured(),
            host: cfg.host || null,
            port: cfg.port,
            secure: cfg.secure,
            from: cfg.from || null,
            // Never return smtp user/pass secrets
        };
    },
    sendTaskInvitationEmail,
    sendSmtpTestEmail,
};
