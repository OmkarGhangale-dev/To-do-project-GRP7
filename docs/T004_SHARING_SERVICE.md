# TaskFlow T-004 — Task Sharing & Permission Service Integration Guide

**Module:** Core Task Sharing, Unsharing & Permission Handling  
**Owner:** Rashika (`Rashika9869`)  
**Branch:** `feature/task-sharing-logic` (branched from `origin/main` @ `b85d0ef`)  
**Status:** Service & tests implemented locally; awaiting team contract confirmation before route wiring and PR merge.

---

## 1. Feature Overview & Rashika's Contribution

TaskFlow T-004 (**Task Sharing and Real-Time Sync**) enables task owners to share existing tasks with other registered TaskFlow users using `view` (Viewer) or `edit` (Editor) permissions, update or revoke access, and collaborate in real time.

Rashika's module (`backend/services/taskSharingService.js`) implements the trusted backend business logic for:
- Validating and normalizing recipient email addresses.
- Resolving registered recipients securely via Firebase Admin Auth (`getUserByEmail`) and Firestore user profile eligibility (`accountStatus === "active"`).
- Enforcing strict owner-only authorization (`task.userId === actorUid`) before recipient lookup (preventing email enumeration) and inside Firestore transactions.
- Atomically updating `sharedWithIds` and `permissions` via `db.runTransaction`.
- Supporting multiple collaborators, permission upgrades/downgrades, idempotent duplicate shares, idempotent unshares, and revocation of deleted/disabled accounts.
- Providing fail-closed permission helpers (`isTaskOwner`, `getTaskPermission`, `canViewTask`, `canEditTask`) for Vedika's API layer.

---

## 2. Firestore Schema (Preserved + Extended)

The existing `tasks/{taskId}` collection uses **`userId`** as the task ownership field. Do **not** rename `userId` to `ownerId` or create a separate `sharedTasks` collection.

### Existing Fields (Preserved)
- `userId`: `string` — Firebase UID of the task owner
- `title`, `description`, `categoryId`, `priority`, `status`, `dueDate`, `dueTime`, `category`, `tags`, `assignedTo`, `estimatedHours`, `createdAt`, `updatedAt`

### Proposed Sharing Extension (Provisional — Confirm with Omkar)
```json
{
  "title": "Prepare quiz questions",
  "userId": "owner_uid",
  "status": "Pending",
  "priority": "High",
  "sharedWithIds": ["recipient_uid_1", "recipient_uid_2"],
  "permissions": {
    "recipient_uid_1": "view",
    "recipient_uid_2": "edit"
  }
}
```
- **Legacy compatibility:** Existing tasks without `sharedWithIds` or `permissions` are treated as unshared (`[]` / `{}`).
- **Corruption safety:** If `sharedWithIds` is present and non-array, or `permissions` is present and non-plain-object / contains invalid values or forbidden prototype keys (`__proto__`, `constructor`, `prototype`), mutations fail explicitly with `500 CORRUPT_SHARING_METADATA` rather than silently discarding data.

---

## 3. Exact Service Exports

Module path: `backend/services/taskSharingService.js` (CommonJS)

```js
const {
  createTaskSharingService,
  createDefaultTaskSharingService,
  SharingServiceError,
  VALID_PERMISSIONS
} = require("../services/taskSharingService");
```

- **`createTaskSharingService({ db, auth, Timestamp, userModel })`**: Dependency-injection factory (does not initialize Firebase on import).
- **`createDefaultTaskSharingService()`**: Lazy helper that requires `../config/db` and `../models/userModel` only when invoked.
- **`SharingServiceError`**: Custom error class with `{ code, statusCode, message }`.
- **`VALID_PERMISSIONS`**: `Object.freeze(["view", "edit"])`.

---

## 4. Function Signatures, Inputs & Outputs

### 4.1 `resolveRecipient(email)`
Validates email format, normalizes (`trim().toLowerCase()`), checks Firebase Auth (`auth.getUserByEmail`) and Firestore `users/{uid}` (`accountStatus === "active"`). Never auto-creates missing profiles or returns full user documents.
- **Input:** `email: string`
- **Output:** `{ uid: string, email: string, displayName: string }`

### 4.2 `shareTask({ taskId, actorUid, recipientEmail, permission })`
Grants access or updates an existing recipient's permission atomically.
- **Input:** `{ taskId: string, actorUid: string, recipientEmail: string, permission: "view" | "edit" }`
- **Output:**
```json
{
  "taskId": "task_123",
  "recipient": { "uid": "uid_bob", "permission": "edit" },
  "sharedWithIds": ["uid_existing", "uid_bob"],
  "permissions": { "uid_existing": "view", "uid_bob": "edit" },
  "alreadyShared": false
}
```
- **Duplicate-sharing behavior (provisional):**
  - Same recipient + same permission → idempotent (`alreadyShared: true`, no redundant write, no duplicate UID).
  - Same recipient + different permission → updates `permissions[uid]` atomically (`alreadyShared: false`, no duplicate UID).

### 4.3 `unshareTask({ taskId, actorUid, recipientUid })`
Revokes access by `recipientUid` atomically. Does **not** require the recipient's Auth account to still exist or be active.
- **Input:** `{ taskId: string, actorUid: string, recipientUid: string }`
- **Output:**
```json
{
  "taskId": "task_123",
  "removedUid": "uid_bob",
  "sharedWithIds": ["uid_existing"],
  "permissions": { "uid_existing": "view" },
  "wasShared": true
}
```
- **Repeated unshare behavior (provisional):** If `recipientUid` is not shared, returns `wasShared: false` without performing an unnecessary Firestore write.

### 4.4 Permission Evaluation Helpers (Pure, Non-Mutating, Fail-Closed)
- `isTaskOwner(task, uid): boolean` — `true` iff `task.userId === uid`.
- `getTaskPermission(task, uid): "owner" | "view" | "edit" | null` — For shared users, requires **both** `uid` in `sharedWithIds` **and** an own-property valid `"view"` / `"edit"` entry in `permissions`. Inherited properties (`toString`, `constructor`, `__proto__`) and malformed metadata always return `null`.
- `canViewTask(task, uid): boolean` — `true` for `"owner"`, `"view"`, or `"edit"`.
- `canEditTask(task, uid): boolean` — `true` for `"owner"` or `"edit"` only.

### 4.5 Proposed Future Addition (Not Yet Implemented — Coordinate Ownership)
`listTaskCollaborators({ taskId, actorUid })` for an owner-only **Manage Access** view:
```json
{
  "taskId": "task_123",
  "ownerId": "uid_owner",
  "collaborators": [
    { "uid": "uid_bob", "email": "bob@example.com", "displayName": "Bob", "permission": "edit" }
  ]
}
```
*(Should verify `task.userId === actorUid` first, resolve minimal info, handle deleted/disabled accounts gracefully so owners can still revoke them, and never expose unrestricted directory lookup.)*

---

## 5. Permission Matrix

| Action | Owner (`userId === uid`) | Editor (`"edit"`) | Viewer (`"view"`) | Unrelated (`null`) |
|---|---|---|---|---|
| View task | Yes | Yes | Yes | No |
| Edit permitted task fields | Yes | Yes | No | No |
| Delete task | Yes | No | No | No |
| Share / change permission | Yes | No | No | No |
| Unshare / revoke access | Yes | No | No | No |

---

## 6. Error Codes & HTTP Mapping

| HTTP | `err.code` | Cause |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Missing/invalid `taskId` or `recipientUid` |
| `400` | `INVALID_EMAIL` | Missing, non-string, malformed, or >254 char email |
| `400` | `INVALID_PERMISSION` | Permission is not `"view"` or `"edit"` |
| `400` | `SELF_SHARE_NOT_ALLOWED` | Owner attempted to share a task with themselves |
| `401` | `UNAUTHENTICATED` | Missing/invalid `actorUid` |
| `403` | `FORBIDDEN_NOT_OWNER` | Non-owner attempted to share, change permission, or unshare |
| `403` | `FORBIDDEN_INSUFFICIENT_PERMISSION` | Reserved for Viewer/Editor unauthorized actions in controller layer |
| `403` | `RECIPIENT_DISABLED` | Recipient Firebase Auth account is disabled or Firestore `accountStatus !== "active"` |
| `404` | `TASK_NOT_FOUND` | Task document does not exist |
| `404` | `RECIPIENT_NOT_FOUND` | Recipient not registered in Firebase Auth or missing Firestore profile |
| `500` | `CORRUPT_SHARING_METADATA` | Existing `sharedWithIds` or `permissions` field is malformed |
| `500` | `DATABASE_ERROR` | Sanitized Firestore failure |
| `503` | `SERVICE_UNAVAILABLE` | Sanitized transient Auth/Firestore failure |

Raw Firebase errors, gRPC details, stack traces, and credentials are never exposed to clients.

---

## 7. Atomic Transaction Design & Concurrency Guarantees

- **Pre-lookup ownership check:** `shareTask` reads `tasks/{taskId}` and verifies `task.userId === actorUid` **before** calling `resolveRecipient`, preventing non-owners from probing whether an email is registered.
- **Transactional read-check-write:** Both `shareTask` and `unshareTask` run inside `db.runTransaction(async (tx) => { ... })`, re-reading the task document, re-verifying ownership, and writing `sharedWithIds`, `permissions`, and `updatedAt` atomically.
- **Safe map updates:** The service never interpolates UIDs into dotted Firestore field paths (e.g., `permissions.${uid}`). It builds clean shallow copies of `sharedWithIds` and `permissions` with prototype-key guards.
- **Preservation:** Unrelated task fields and other collaborators' entries are preserved on every write.

---

## 8. Team Integration Guidance

### 8.1 For Vedika (Backend API & Task Updates)
```js
const { createDefaultTaskSharingService, SharingServiceError } = require("../services/taskSharingService");
const sharingService = createDefaultTaskSharingService();

// Example: POST /api/tasks/:id/share (MUST use verified Firebase ID token -> req.user.uid)
const shareHandler = async (req, res, next) => {
  try {
    const result = await sharingService.shareTask({
      taskId: req.params.id,
      actorUid: req.user.uid,
      recipientEmail: req.body.email,
      permission: req.body.permission
    });
    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    if (err instanceof SharingServiceError) {
      return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    }
    return next(err);
  }
};
```
**Critical for `updateTask` (Editor updates):**  
Do **not** check `canEditTask` in a separate read before updating. Perform the authorization check **inside the same `db.runTransaction`** as `tx.update(...)`:
1. Read `tasks/{id}` inside `tx.get(taskRef)`.
2. Check `sharingService.canEditTask(snap.data(), req.user.uid)`. If `false`, throw `403 FORBIDDEN_INSUFFICIENT_PERMISSION`.
3. If `!sharingService.isTaskOwner(snap.data(), req.user.uid)`, restrict updates to permitted task fields only (never allow Editors to modify `userId`, `sharedWithIds`, `permissions`, or delete the task).

### 8.2 Proposed API Contract for Krishna (Frontend UI)
- `POST /api/tasks/:id/share` — Body: `{ "email": "user@example.com", "permission": "view" | "edit" }`
- `DELETE /api/tasks/:id/share/:recipientUid` — Revoke collaborator access
- `GET /api/tasks/shared` — List tasks shared with `req.user.uid` (Vedika's endpoint)
- **Manage Access (proposed):** `GET /api/tasks/:id/collaborators` (pending Vedika/Omkar confirmation)

### 8.3 Firestore Query Requirements for Arya (Real-Time Sync)
Use two separate `onSnapshot` listeners and merge client-side by `task.id`:
1. Owned tasks: `query(collection(db, "tasks"), where("userId", "==", currentUser.uid))`
2. Shared tasks: `query(collection(db, "tasks"), where("sharedWithIds", "array-contains", currentUser.uid))`
- Always return/call the `unsubscribe` functions on unmount, sign-out, or user change.

### 8.4 Security Rules & Auth Hardening for Omkar
1. **Authentication vulnerability (CRITICAL):**
   - `backend/middlewares/authMiddleware.js` currently decodes JWT payloads without verifying cryptographic signatures when `payload.iss === serviceAccount.client_email`.
   - `backend/controllers/authController.js` currently allows `POST /api/auth/login` with `{ email }` alone (no password or verified ID token) and mints a custom token.
   - **These must be fixed before enabling sharing endpoints in production**, because `taskSharingService` relies on `req.user.uid` coming from a genuinely verified Firebase ID token.
2. **Firestore Security Rules (`database/firestore.rules`) sketch to adapt & test:**
   ```
   match /tasks/{taskId} {
     allow read: if isSignedIn() && (
       resource.data.userId == request.auth.uid ||
       request.auth.uid in resource.data.sharedWithIds
     );
     allow update: if isSignedIn() && (
       resource.data.userId == request.auth.uid ||
       (
         request.auth.uid in resource.data.sharedWithIds &&
         resource.data.permissions[request.auth.uid] == 'edit' &&
         request.resource.data.userId == resource.data.userId &&
         request.resource.data.sharedWithIds == resource.data.sharedWithIds &&
         request.resource.data.permissions == resource.data.permissions
       )
     );
     allow delete: if isSignedIn() && resource.data.userId == request.auth.uid;
   }
   ```
   *(Also align `priority` / `status` allowed lists in `firestore.rules` with `taskController.js`, and keep `users/{uid}` reads restricted.)*

---

## 9. Emulator Setup, Test Commands & Known Limitations

### Reproducible Test Commands
```powershell
# 1. Default backend regression + sharing unit tests (emulator suite skips fail-closed):
cd backend
npm test

# 2. Sharing unit tests only:
npx jest tests/taskSharing.test.js

# 3. Real Firebase Auth + Firestore Emulator tests (using an isolated emulator config):
# Requires Java 11+ (tested with OpenJDK 17.0.19) and firebase-tools (tested with 13.29.1)
$env:FIREBASE_PROJECT_ID = "demo-taskflow-test"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
$env:NO_PROXY = "127.0.0.1,localhost"
firebase emulators:exec --config <temp-emulator-config.json> --project demo-taskflow-test --only auth,firestore "npm --prefix backend test -- tests/taskSharing.emulator.test.js"
```

### Known Test Limitations
- **Test-only `jwks-rsa` stub:** `backend/tests/taskSharing.emulator.test.js` stubs `jwks-rsa` (`jest.mock("jwks-rsa", ...)`) solely so Jest's CommonJS runner does not fail parsing `jose` (pure ESM) when loading `firebase-admin/auth`.
- **Scope of emulator proof:** Passing emulator tests prove real Firebase Auth `getUserByEmail` lookup, Firestore `runTransaction` persistence, and overlapping concurrent sharing/unsharing atomicity. They do **not** independently prove production JWT signature verification or client-side Firestore Security Rules enforcement (which require Omkar's auth hardening and Security Rules tests).

---

## 10. Verified Test Evidence
- **Default `npm test`:** `97 passed` (`78` existing regression tests across `api.test.js`, `ai.test.js`, `overdue.test.js` + `19` unit test blocks in `taskSharing.test.js`), `0 failed`, `8 skipped` (`taskSharing.emulator.test.js` fail-closed skip).
- **Isolated Emulator `emulators:exec` run:** `8 passed`, `0 failed`, `0 skipped` in `taskSharing.emulator.test.js` (covering all 12 emulator scenarios including concurrent `Promise.all` transactions).
