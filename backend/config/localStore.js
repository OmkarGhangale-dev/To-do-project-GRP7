const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const STORE_DIR = path.join(__dirname, "../.dev-data");
const STORE_FILE = path.join(STORE_DIR, "taskflow-store.json");

class LocalTimestamp {
    constructor(seconds, nanoseconds = 0) {
        this._seconds = seconds;
        this._nanoseconds = nanoseconds;
    }

    static now() {
        const ms = Date.now();
        return new LocalTimestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);
    }

    static fromDate(date) {
        const ms = date.getTime();
        return new LocalTimestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);
    }

    toMillis() {
        return this._seconds * 1000 + Math.floor(this._nanoseconds / 1e6);
    }

    toDate() {
        return new Date(this.toMillis());
    }

    toJSON() {
        return { _seconds: this._seconds, _nanoseconds: this._nanoseconds };
    }
}

function hydrateTimestamps(obj) {
    if (obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) return obj.map(hydrateTimestamps);
    if (typeof obj === "object") {
        if (
            Object.keys(obj).length <= 2 &&
            typeof obj._seconds === "number" &&
            (obj._nanoseconds === undefined || typeof obj._nanoseconds === "number")
        ) {
            return new LocalTimestamp(obj._seconds, obj._nanoseconds || 0);
        }
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
            out[k] = hydrateTimestamps(v);
        }
        return out;
    }
    return obj;
}

function loadStore() {
    try {
        if (!fs.existsSync(STORE_DIR)) {
            fs.mkdirSync(STORE_DIR, { recursive: true });
        }
        if (fs.existsSync(STORE_FILE)) {
            const raw = fs.readFileSync(STORE_FILE, "utf8");
            const parsed = JSON.parse(raw);
            return hydrateTimestamps(parsed);
        }
    } catch (err) {
        console.warn("Could not read local dev store, initializing clean store:", err.message);
    }
    return {
        authUsers: {},
        users: {},
        tasks: {},
        categories: {},
        subtasks: {},
        _healthcheck: {}
    };
}

function saveStore(store) {
    if (!fs.existsSync(STORE_DIR)) {
        fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), "utf8");
}

function getCollectionData(store, name) {
    if (!store[name]) store[name] = {};
    return store[name];
}

function compareValues(a, b) {
    const valA = a && typeof a.toMillis === "function" ? a.toMillis() : a;
    const valB = b && typeof b.toMillis === "function" ? b.toMillis() : b;
    if (valA === valB) return 0;
    if (valA === undefined || valA === null) return -1;
    if (valB === undefined || valB === null) return 1;
    return valA < valB ? -1 : 1;
}

class LocalQuery {
    constructor(collectionName, filters = [], orderBys = [], limitCount = null) {
        this.collectionName = collectionName;
        this.filters = filters;
        this.orderBys = orderBys;
        this.limitCount = limitCount;
    }

    where(field, op, value) {
        return new LocalQuery(
            this.collectionName,
            [...this.filters, { field, op, value }],
            this.orderBys,
            this.limitCount
        );
    }

    orderBy(field, direction = "asc") {
        return new LocalQuery(
            this.collectionName,
            this.filters,
            [...this.orderBys, { field, direction }],
            this.limitCount
        );
    }

    limit(count) {
        return new LocalQuery(this.collectionName, this.filters, this.orderBys, count);
    }

    async get() {
        const store = loadStore();
        const col = getCollectionData(store, this.collectionName);
        let entries = Object.entries(col).map(([id, data]) => ({
            id,
            data: () => ({ ...data }),
            exists: true
        }));

        for (const f of this.filters) {
            entries = entries.filter((doc) => {
                const val = doc.data()[f.field];
                if (f.op === "==") return val === f.value;
                if (f.op === "!=") return val !== f.value;
                return true;
            });
        }

        for (const o of this.orderBys) {
            entries.sort((a, b) => {
                const cmp = compareValues(a.data()[o.field], b.data()[o.field]);
                return o.direction === "desc" ? -cmp : cmp;
            });
        }

        if (typeof this.limitCount === "number") {
            entries = entries.slice(0, this.limitCount);
        }

        return {
            empty: entries.length === 0,
            size: entries.length,
            docs: entries,
            forEach: (cb) => entries.forEach(cb)
        };
    }
}

function createLocalDb() {
    return {
        collection(name) {
            return {
                doc(id) {
                    const docId = id || crypto.randomBytes(10).toString("hex");
                    return {
                        id: docId,
                        async get() {
                            const store = loadStore();
                            const col = getCollectionData(store, name);
                            const record = col[docId];
                            return {
                                exists: Boolean(record),
                                id: docId,
                                data: () => (record ? { ...record } : undefined)
                            };
                        },
                        async set(data) {
                            const store = loadStore();
                            const col = getCollectionData(store, name);
                            col[docId] = hydrateTimestamps(data);
                            saveStore(store);
                        },
                        async update(data) {
                            const store = loadStore();
                            const col = getCollectionData(store, name);
                            if (!col[docId]) {
                                throw new Error(`Document ${name}/${docId} not found`);
                            }
                            col[docId] = { ...col[docId], ...hydrateTimestamps(data) };
                            saveStore(store);
                        },
                        async delete() {
                            const store = loadStore();
                            const col = getCollectionData(store, name);
                            delete col[docId];
                            saveStore(store);
                        }
                    };
                },
                async add(data) {
                    const store = loadStore();
                    const col = getCollectionData(store, name);
                    const id = crypto.randomBytes(10).toString("hex");
                    col[id] = hydrateTimestamps(data);
                    saveStore(store);
                    return { id };
                },
                where(field, op, value) {
                    return new LocalQuery(name, [{ field, op, value }]);
                },
                orderBy(field, direction = "asc") {
                    return new LocalQuery(name, [], [{ field, direction }]);
                },
                limit(count) {
                    return new LocalQuery(name, [], [], count);
                },
                async get() {
                    return new LocalQuery(name).get();
                }
            };
        }
    };
}

function getDevSecret() {
    return process.env.DEV_AUTH_SECRET || "taskflow_g7_local_dev_secret_key";
}

function signDevToken(payload) {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(
        JSON.stringify({
            ...payload,
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7 // 7 days
        })
    ).toString("base64url");
    const sig = crypto
        .createHmac("sha256", getDevSecret())
        .update(`${header}.${body}`)
        .digest("base64url");
    return `${header}.${body}.${sig}`;
}

function verifyDevToken(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) {
        throw new Error("Invalid token format");
    }
    const [header, body, sig] = parts;
    const expectedSig = crypto
        .createHmac("sha256", getDevSecret())
        .update(`${header}.${body}`)
        .digest("base64url");

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        throw new Error("Invalid token signature");
    }
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
        throw new Error("Token expired");
    }
    return payload;
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${hash}`;
}

function verifyPasswordHash(password, storedHash) {
    if (!storedHash || !storedHash.includes(":")) return false;
    const [salt, key] = storedHash.split(":");
    const keyBuf = Buffer.from(key, "hex");
    const derived = crypto.scryptSync(password, salt, 64);
    return keyBuf.length === derived.length && crypto.timingSafeEqual(keyBuf, derived);
}

function createLocalAuth() {
    return {
        async createUser({ email, password, displayName }) {
            const cleanEmail = (email || "").trim().toLowerCase();
            const store = loadStore();
            const existing = Object.values(store.authUsers || {}).find((u) => u.email === cleanEmail);
            if (existing) {
                const err = new Error("Email already exists");
                err.code = "auth/email-already-exists";
                throw err;
            }
            const uid = "local-" + crypto.randomBytes(8).toString("hex");
            if (!store.authUsers) store.authUsers = {};
            store.authUsers[uid] = {
                uid,
                email: cleanEmail,
                displayName: displayName || cleanEmail.split("@")[0],
                passwordHash: password ? hashPassword(password) : null,
                emailVerified: true,
                createdAt: new Date().toISOString()
            };
            saveStore(store);
            return {
                uid,
                email: cleanEmail,
                displayName: store.authUsers[uid].displayName,
                emailVerified: true
            };
        },
        async getUserByEmail(email) {
            const cleanEmail = (email || "").trim().toLowerCase();
            const store = loadStore();
            const found = Object.values(store.authUsers || {}).find((u) => u.email === cleanEmail);
            if (!found) {
                const err = new Error("User not found");
                err.code = "auth/user-not-found";
                throw err;
            }
            return {
                uid: found.uid,
                email: found.email,
                displayName: found.displayName,
                emailVerified: true
            };
        },
        async getUser(uid) {
            const store = loadStore();
            const found = (store.authUsers || {})[uid];
            if (!found) {
                const err = new Error("User not found");
                err.code = "auth/user-not-found";
                throw err;
            }
            return {
                uid: found.uid,
                email: found.email,
                displayName: found.displayName,
                emailVerified: true
            };
        },
        async verifyLocalPassword(email, password) {
            const cleanEmail = (email || "").trim().toLowerCase();
            const store = loadStore();
            const found = Object.values(store.authUsers || {}).find((u) => u.email === cleanEmail);
            if (!found) return null;
            if (!found.passwordHash || !verifyPasswordHash(password, found.passwordHash)) {
                return false;
            }
            return {
                uid: found.uid,
                email: found.email,
                displayName: found.displayName,
                emailVerified: true
            };
        },
        async createCustomToken(uid) {
            const store = loadStore();
            const found = (store.authUsers || {})[uid];
            return signDevToken({
                uid,
                email: found?.email || "",
                email_verified: true
            });
        },
        async verifyIdToken(token) {
            const decoded = verifyDevToken(token);
            return {
                uid: decoded.uid,
                email: decoded.email || "",
                emailVerified: Boolean(decoded.email_verified ?? true),
                email_verified: Boolean(decoded.email_verified ?? true)
            };
        }
    };
}

module.exports = {
    LocalTimestamp,
    createLocalDb,
    createLocalAuth
};
