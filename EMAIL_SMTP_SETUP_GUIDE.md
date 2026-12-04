# Email & SMTP Setup Guide for TaskFlow

TaskFlow supports **real outbound collaboration invitation emails** using **Nodemailer SMTP** directly inside the Node.js / Express backend (`backend/services/emailService.js`).

> **Important:** Because Express SMTP runs on your own backend (`localhost` or Render), **you do NOT need a paid Firebase Blaze plan** to send task invitation emails. Firebase **Spark (Free)** works completely end-to-end with in-app notifications, Firestore real-time sync, AND direct SMTP email delivery!

---

## Option A vs Option B: Which Email Path Should You Use?

| Approach | Firebase Plan | Setup Difficulty | Recommendation |
|---|---|---|---|
| **Option A: Express Backend SMTP (`backend/.env` + Nodemailer)** | **Spark (Free)** | Easy (5 mins with Gmail App Password or Brevo) | **Recommended** — works locally and on Render with $0 Firebase billing required |
| **Option B: Firebase Cloud Functions v2 (`functions/`)** | **Blaze (Pay-as-you-go)** | Requires billing account + Firebase CLI deploy | Optional — auto-skips if Express SMTP already sent (`emailDeliveryStatus === "sent"`) so invitations never double-email |

---

## Option 1 (Fastest): Gmail SMTP with an App Password

Google blocks regular account passwords for SMTP. You **must** generate a 16-character **App Password**:

1. **Enable 2-Step Verification:**
   - Open [Google Account Security](https://myaccount.google.com/security).
   - Under **"How you sign in to Google"**, click **2-Step Verification** and turn it ON if disabled.
2. **Generate an App Password:**
   - Return to [Google Account Security](https://myaccount.google.com/security) (or visit [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)).
   - Enter an app name such as **`TaskFlow SMTP`** and click **Create**.
   - Copy the **16-character password** shown (spaces don't matter, e.g. `abcd efgh ijkl mnop` → `abcdefghijklmnop`).
3. **Add to `backend/.env`:**

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your.gmail@gmail.com
SMTP_PASS=your16charapppassword
SMTP_FROM="TaskFlow Invitations <your.gmail@gmail.com>"
APP_URL=http://localhost:3000
```

*(Note: For TLS on port `465`, use `SMTP_PORT=465` and `SMTP_SECURE=true`. For STARTTLS on port `587`, use `SMTP_SECURE=false`.)*

---

## Option 2: Brevo (Recommended for Production / Render)

Gmail enforces daily personal sending limits and may throttle cloud IPs. **Brevo** (formerly Sendinblue) includes a generous free SMTP tier (300 emails/day without a credit card):

1. Create a free account at [Brevo](https://www.brevo.com/).
2. Go to **SMTP & API → SMTP tab** in your Brevo dashboard.
3. Verify your sender email under **Senders, Domains & Dedicated IPs**.
4. Copy the SMTP credentials into `backend/.env`:

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-brevo-smtp-login@smtp-brevo.com
SMTP_PASS=your-brevo-smtp-key
SMTP_FROM="TaskFlow <your-verified-sender@yourdomain.com>"
APP_URL=https://your-vercel-app.vercel.app
```

---

## Option 3: SendGrid

1. Create a **Single Sender Verification** in SendGrid **Settings → Sender Authentication**.
2. Create an API key with **Mail Send** permission under **Settings → API Keys**.
3. Configure `backend/.env`:

```env
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=SG.your_sendgrid_api_key
SMTP_FROM="TaskFlow <your-verified-sender@yourdomain.com>"
```

---

## Verifying SMTP Status & Sending a Test Email

After updating `backend/.env` and restarting the backend (`cd backend && npm run dev`):

### 1. Check SMTP Status (Non-Secret)
Call `GET /api/shares/email-status` with a valid Firebase Bearer token:
- Response when configured (notice `user` and `pass` are **never** exposed):
  ```json
  {
    "success": true,
    "data": {
      "configured": true,
      "host": "smtp.gmail.com",
      "port": 587,
      "secure": false,
      "from": "TaskFlow Invitations <your.gmail@gmail.com>"
    }
  }
  ```

### 2. Trigger a Self-Test Email
Call `POST /api/shares/test-email` with JSON body `{ "email": "recipient@example.com" }` (or omit `email` to send to your signed-in account's email):
- Returns HTTP `200` with `{ "success": true, "message": "Test email delivered to ...", "data": { "messageId": "..." } }`.
- If SMTP env vars are missing, returns HTTP `400` prompting you to set `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS`.
- If the SMTP relay rejects login/connection, returns HTTP `502` with the relay error message.

---

## Security & Production Deployment Checklist

- **Never** add `SMTP_USER` or `SMTP_PASS` to `frontend/.env` or any `VITE_*` variable.
- Keep `backend/.env` ignored by Git (`.gitignore` excludes `.env`).
- On **Render**, add `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and `APP_URL=https://your-vercel-domain.vercel.app` inside **Render Dashboard → Service → Environment**.
- When an invitation email fails due to temporary SMTP downtime, TaskFlow still saves the invitation in Firestore (`emailDeliveryStatus: "failed"` or `"skipped"`) and delivers the in-app notification immediately so collaboration never blocks.
