const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const fs = require("fs");
const path = require("path");

const { LocalTimestamp, createLocalDb, createLocalAuth } = require("./localStore");

let serviceAccount = null;

// 1. Try loading from FIREBASE_SERVICE_ACCOUNT environment variable (for Render / cloud deployments)
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
        serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } catch {
        try {
            const decoded = Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT, 'base64').toString('utf8');
            serviceAccount = JSON.parse(decoded);
        } catch (e) {
            console.error("Failed to parse FIREBASE_SERVICE_ACCOUNT environment variable:", e.message);
        }
    }
}

// 2. Try loading from serviceAccountKey.json file or custom path
if (!serviceAccount) {
    const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH || path.join(__dirname, "../serviceAccountKey.json");
    if (fs.existsSync(keyPath)) {
        try {
            serviceAccount = require(keyPath);
        } catch (e) {
            console.warn("Could not require service account file:", e.message);
        }
    }
}

// Strictly development-only fallback when Firebase Admin credentials are absent locally.
// Production (NODE_ENV=production) and Jest unit tests (JEST_WORKER_ID set) always use Firebase Admin / mocks.
const isLocalDevMode = Boolean(
    !serviceAccount &&
    process.env.NODE_ENV !== "production" &&
    !process.env.JEST_WORKER_ID &&
    process.env.USE_LOCAL_DEV_STORE !== "false"
);

let db;
let auth;
let EffectiveTimestamp;

if (isLocalDevMode) {
    console.info("[TaskFlow DB] Firebase service account not found in dev mode — using local development persistence store.");
    db = createLocalDb();
    auth = createLocalAuth();
    EffectiveTimestamp = LocalTimestamp;
} else {
    if (!getApps().length) {
        if (serviceAccount) {
            initializeApp({
                credential: cert(serviceAccount),
                projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id
            });
        } else {
            initializeApp({
                projectId: process.env.FIREBASE_PROJECT_ID
            });
        }
    }
    db = getFirestore();
    auth = getAuth();
    EffectiveTimestamp = Timestamp;
}

module.exports = { db, auth, Timestamp: EffectiveTimestamp, serviceAccount, isLocalDevMode };