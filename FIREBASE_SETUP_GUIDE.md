# Firebase Console & Cloud Functions Configuration Guide for TaskFlow

This beginner-friendly guide walks you step by step through configuring **Firebase Authentication**, **Cloud Firestore**, **Security Rules**, **Composite Indexes**, and **Cloud Functions (Email Invitations)** for TaskFlow.

---

## Important: Free Spark Plan vs Blaze Plan (Billing Explanation)

Before you enable anything, understand what costs money and what is free:

| Feature | Firebase Plan Required | Cost & Free Tier |
|---|---|---|
| **Firebase Authentication** (Email/Password & Google Sign-In) | **Spark (Free)** | Free for unlimited standard sign-ins |
| **Cloud Firestore** (Database + Real-time `onSnapshot` Sync) | **Spark (Free)** | Free tier: 50K reads, 20K writes, 20K deletes per day |
| **Firestore Security Rules & Indexes** | **Spark (Free)** | Included free |
| **Express Backend on Render + Frontend on Vercel** | **Spark (Free)** | Express backend uses `firebase-admin` and works on Spark plan |
| **In-App Collaboration Invitations & Real-Time Sync** | **Spark (Free)** | Works 100% end-to-end without Cloud Functions |
| **Firebase Cloud Functions v2 (Automated Outbound Email)** | **Blaze (Pay-as-you-go)** | Required by Google Cloud to build/deploy Cloud Functions (`Cloud Run` + `Artifact Registry`). Includes a **2,000,000 free invocations/month** quota; small student/team usage typically costs **$0/month**, though a billing card must be attached and setting a **$5 budget alert** is strongly recommended. |

> **You do NOT need the Blaze plan to run, test, or demonstrate TaskFlow's task sharing, invitations, permissions, or real-time synchronization.** Everything works on the free **Spark** plan via in-app notifications, pending invitation acceptance, and Firestore live listeners. Enable Blaze **only** if you want actual external emails sent via Firebase Cloud Functions.

---

## Security Rule #1: Public Client Config vs Private Server Secrets

Never confuse these two sets of credentials:

| Type | Variables | Where Used | Safe in Browser / `VITE_`? |
|---|---|---|---|
| **Public Web App Config** | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | `frontend/.env` (and Vercel Env Vars) | **Yes** — Firebase Web API keys are public client identifiers restricted by Security Rules |
| **Private Server Credentials** | `backend/serviceAccountKey.json`, `FIREBASE_SERVICE_ACCOUNT`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `SMTP_USER`, `SMTP_PASS` | `backend/.env` (Render) and `functions/.env` (Firebase Secrets) | **NEVER** — never put these in `frontend/.env`, never prefix with `VITE_`, never commit to Git |

---

## Step 1: Create or Select a Firebase Project

1. Open the **[Firebase Console](https://console.firebase.google.com/)** and sign in with your Google account.
2. Either select your existing project (for example, `taskflow-grp7`) or click **Add project** / **Create a project**:
   - Enter project name (e.g. `TaskFlow`).
   - Google Analytics is optional (you can disable it for simpler setup).
   - Click **Create project** and wait for provisioning.

---

## Step 2: Register a Web App & Copy Frontend Config

1. In the Firebase Console left sidebar, click the **gear icon** next to **Project Overview** → select **Project settings**.
2. Scroll down to the **Your apps** section under the **General** tab.
3. Click the **`</>` (Web)** icon (or select your existing Web App if one is already registered).
4. Enter an App nickname (e.g., `TaskFlow Web`) → leave Firebase Hosting unchecked (since the frontend deploys to Vercel) → click **Register app**.
5. Copy the values shown inside `const firebaseConfig = { ... }`:
   - `apiKey`
   - `authDomain`
   - `projectId`
   - `storageBucket`
   - `messagingSenderId`
   - `appId`
6. Paste them into **`frontend/.env`** (copy from `frontend/.env.example` first):

```env
VITE_API_URL=http://localhost:5000/api

VITE_FIREBASE_API_KEY=AIzaSy...your-actual-key...
VITE_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project-id.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012
VITE_FIREBASE_APP_ID=1:123456789012:web:abcdef123456
VITE_GOOGLE_CLIENT_ID=
```

---

## Step 3: Enable Firebase Authentication Providers

1. In the Firebase Console left sidebar, go to **Build → Authentication** → click **Get started**.
2. Open the **Sign-in method** tab:
   - Click **Email/Password** → toggle **Enable** ON → click **Save**.
   - Click **Google** → toggle **Enable** ON → choose a **Project support email** → click **Save**.
3. Open the **Settings** tab inside Authentication → click **Authorized domains**:
   - Verify `localhost` is listed (for local development).
   - When you deploy to Vercel, click **Add domain** and add your Vercel domain (e.g., `your-app.vercel.app`) so Google popup sign-in works in production.

---

## Step 4: Create Cloud Firestore & Set Location

1. In the Firebase Console left sidebar, go to **Build → Firestore Database** → click **Create database**.
2. Select **Standard edition** (default) → click **Next**.
3. **Database ID & Location:**
   - Leave Database ID as `(default)`.
   - Choose the region closest to you / your Render backend (e.g., `asia-south1 (Mumbai)` or `us-central1`). **Note:** Location cannot be changed later.
4. **Security Rules starting mode:**
   - Choose **Start in production mode** (we will deploy exact TaskFlow rules in Step 6) → click **Create**.

---

## Step 5: Obtain Private Backend Credentials (Service Account)

Your Node.js/Express backend uses `firebase-admin` to verify ID tokens, resolve invited user emails securely, enforce permissions, and write Firestore data.

1. In Firebase Console → **Project settings** (gear icon) → open the **Service accounts** tab.
2. Click **Generate new private key** → confirm **Generate key**. A `.json` file downloads.
3. **For Local Development:**
   - Rename the downloaded file to `serviceAccountKey.json` and place it at:
     `taskflow/backend/serviceAccountKey.json`
   - Ensure `backend/.env` has:
     ```env
     PORT=5000
     NODE_ENV=development
     FIREBASE_PROJECT_ID=your-project-id
     FIREBASE_SERVICE_ACCOUNT_KEY_PATH=./serviceAccountKey.json
     GROQ_API_KEY=your_groq_api_key
     GEMINI_API_KEY=your_gemini_api_key
     ```
   - Verify `backend/serviceAccountKey.json` is listed in `.gitignore` (it already is). **Never commit this file.**
4. **For Render / Cloud Deployment:**
   - Do **not** upload `serviceAccountKey.json` to Git. Instead, base64-encode the JSON file in PowerShell or bash:
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("backend\serviceAccountKey.json"))
     ```
     or on macOS/Linux:
     ```bash
     base64 -w 0 backend/serviceAccountKey.json
     ```
   - Set that base64 string as the `FIREBASE_SERVICE_ACCOUNT` environment variable in Render.

---

## Step 6: Deploy Firestore Security Rules & Composite Indexes

TaskFlow includes production-ready Security Rules (`database/firestore.rules`) and Indexes (`database/firestore.indexes.json`) that allow:
- Users to read/update only their own profile (`users/{userId}` — preventing client-side email scraping).
- Task **owners** to create, read, update, and delete their tasks.
- Task **collaborators** (present in `collaboratorIds`) to read shared tasks in real time via `onSnapshot`.
- Collaborators with `'edit'` permission in `collaboratorPermissions[uid]` to update task content/status/deadlines while blocking edits to ownership/sharing fields (`userId`, `ownerId`, `collaboratorIds`, `collaboratorPermissions`, `sharedWith`).
- Only owners and invitees to read/act on `taskInvitations`.
- Only recipients to read/mark-read/delete their `notifications`.

### Option A — Deploy via Firebase CLI (Recommended)

1. Verify `.firebaserc` matches your Firebase Project ID:
   ```json
   {
     "projects": {
       "default": "your-firebase-project-id"
     }
   }
   ```
2. Install Firebase CLI (if not already installed) and deploy rules + indexes:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase deploy --only firestore
   ```

### Option B — Paste Manually in Firebase Console

1. Go to **Build → Firestore Database → Rules** tab in Firebase Console.
2. Copy the entire contents of `database/firestore.rules` and click **Publish**.
3. Go to **Build → Firestore Database → Indexes** tab → create the composite indexes defined in `database/firestore.indexes.json` if prompted by Firestore console errors.

---

## Step 7: Firestore Data Schema Reference

### `users/{uid}`
- `name`: string
- `email`: string (lowercase, trimmed)
- `avatar`: string (URL)
- `department`: string
- `role`: `'user' | 'admin'`
- `accountStatus`: `'active'`
- `createdAt`, `updatedAt`: Timestamp

### `tasks/{taskId}`
- `userId`: string (Owner UID)
- `ownerId`, `ownerName`, `ownerEmail`: string
- `title`, `description`, `category`, `priority`, `status`, `dueDate`, `dueTime`, `tags`, `assignedTo`, `estimatedHours`
- `collaboratorIds`: `string[]` (used for `array-contains` queries and Firestore Security Rules)
- `collaboratorPermissions`: `{ [uid]: 'view' | 'edit' }`
- `sharedWith`: `Array<{ userId, name, email, avatar, permission, sharedAt }>`
- `lastUpdatedBy`: string
- `lastUpdatedAt`: string (ISO timestamp)
- `version`: number (incremented on every update for concurrent edit conflict detection)
- `activity`: `Array<{ id, actorId, actorName, action, timestamp }>`

### `taskInvitations/{invitationId}`
- `taskId`, `taskTitle`, `taskDescription`, `taskPriority`, `taskDueDate`
- `ownerId`, `ownerName`, `ownerEmail`
- `inviteeId`, `inviteeEmail`, `inviteeName`, `inviteeAvatar`
- `permission`: `'view' | 'edit'`
- `status`: `'pending' | 'accepted' | 'declined' | 'revoked' | 'expired'`
- `emailDeliveryStatus`: `'pending' | 'sent' | 'skipped' | 'failed'`
- `createdAt`, `updatedAt`, `expiresAt`, `respondedAt`: ISO timestamps

### `notifications/{notificationId}`
- `recipientId`: string (Target user UID)
- `type`: `'invitation' | 'invitation_accepted' | 'invitation_declined' | 'invitation_revoked' | 'task_updated' | 'deadline' | 'overdue' | 'created' | 'completed' | 'system'`
- `title`, `message`, `taskId`, `invitationId`, `actorName`, `read`, `timestamp`, `createdAt`

---

## Step 8: External Email Delivery — Express SMTP (Spark Free) vs Cloud Functions (Optional Blaze)

1. **Recommended on Free Spark Plan (Express SMTP):**
   - You can send real outbound invitation emails directly from the Node.js/Express backend (`backend/services/emailService.js`) using `nodemailer` with Gmail App Password, Brevo, or SendGrid — **no Firebase Blaze plan needed**.
   - Follow [`EMAIL_SMTP_SETUP_GUIDE.md`](./EMAIL_SMTP_SETUP_GUIDE.md) to set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in `backend/.env` and verify via `POST /api/shares/test-email`.

2. **Optional Cloud Functions v2 (`functions/index.js`, Requires Blaze Plan):**
   - TaskFlow also includes `onTaskInvitationCreated` in `functions/index.js`. It automatically skips invitations whose `emailDeliveryStatus` is already `"sent"`, preventing duplicate emails if Express SMTP is active.
   - Only deploy Cloud Functions if you want serverless Firestore-trigger email delivery via Google Cloud (requires upgrading Firebase to **Blaze** with a $5/month budget alert recommended).

### Setup Steps

1. **Upgrade to Blaze Plan:** In Firebase Console bottom-left, click **Spark** → **Upgrade** → link a billing account.
2. **Choose an SMTP Email Provider:**
   - **Gmail SMTP (good for testing):** Enable 2-Step Verification on your Google Account → go to Google Account → Security → **App passwords** → generate a 16-character App Password. Use `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=you@gmail.com`, `SMTP_PASS=<16-char-app-password>`.
   - **Resend / SendGrid / Mailgun (recommended for production):** Create a free-tier SMTP key and use their SMTP host (`smtp.resend.com` or `smtp.sendgrid.net`).
3. **Install Function dependencies & configure `functions/.env`:**
   ```bash
   cd functions
   npm install
   cp .env.example .env
   # Edit functions/.env with your real SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, APP_URL
   ```
   > `functions/.env` is excluded by `.gitignore` and deployed only server-side to Google Cloud. Never store SMTP secrets in `frontend/.env`.
4. **Deploy the Cloud Function:**
   ```bash
   cd ..
   firebase deploy --only functions
   ```
5. **Check logs if testing email delivery:**
   ```bash
   firebase functions:log
   ```

*(Alternative without custom code: Firebase Extensions offers the official "Trigger Email from Firestore" extension on Blaze plan, though `functions/index.js` is already wired directly to `taskInvitations/{invitationId}` with zero extra collections required.)*

---

## Step 9: Verification Checklist

1. **Backend health check:** Visit `http://localhost:5000/` → confirm `{ "success": true, "firebase": "connected" }`.
2. **User A & User B test:**
   - Register two separate accounts (e.g., in Chrome normal window and Chrome Incognito window).
   - In User A's **My Tasks**, click the **Share** icon on a task, enter User B's email, select **Can Edit**, and click **Send Invitation**.
   - In User B's browser (without refreshing), check **Shared With Me** or **Notification Centre** → accept the invitation.
   - Verify the task immediately appears in User B's **Shared With Me** view and has the **Firestore Live Sync** indicator.
   - Edit the task title/status in User B's window → confirm User A sees the change appear automatically in real time without refreshing.
   - Change User B's permission to **View Only** in User A's `TaskDetailModal` → confirm User B immediately sees the **View Only** lock banner and cannot edit.
