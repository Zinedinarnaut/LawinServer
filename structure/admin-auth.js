const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { v4: uuidv4 } = require("uuid");
const datastores = require("./datastores.js");

const STORE_DIR = path.join(__dirname, "..", "database");
const STORE_FILE = path.join(STORE_DIR, "admin-auth.json");
const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 12;
const ADMIN_STORE_KEY = "lawin_admin_auth";

let cache = null;
let initialized = false;

function nowIso() {
    return new Date().toISOString();
}

function ensureDirectory(directory) {
    if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
}

function defaultStore() {
    const now = nowIso();
    return {
        meta: {
            schemaVersion: 1,
            createdAt: now,
            updatedAt: now
        },
        users: {},
        sessions: {}
    };
}

function safeReadStore() {
    try {
        return JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
    } catch (err) {
        return defaultStore();
    }
}

function loadStore() {
    if (cache) return cache;
    ensureDirectory(STORE_DIR);
    if (!fs.existsSync(STORE_FILE)) {
        cache = defaultStore();
        fs.writeFileSync(STORE_FILE, JSON.stringify(cache, null, 2));
        return cache;
    }
    cache = safeReadStore();
    if (!cache.meta) cache.meta = defaultStore().meta;
    if (!cache.users) cache.users = {};
    if (!cache.sessions) cache.sessions = {};
    return cache;
}

async function initializeAdminAuthStore() {
    if (initialized) return;
    const local = loadStore();

    if (datastores.isPostgresReady()) {
        try {
            const remote = await datastores.loadJsonStore(ADMIN_STORE_KEY);
            if (remote && typeof remote === "object") {
                cache = remote;
                if (!cache.meta) cache.meta = defaultStore().meta;
                if (!cache.users) cache.users = {};
                if (!cache.sessions) cache.sessions = {};
                fs.writeFileSync(STORE_FILE, JSON.stringify(cache, null, 2));
            } else {
                await datastores.saveJsonStore(ADMIN_STORE_KEY, local);
            }
        } catch (err) {
            console.log(`[lawin] admin-auth postgres hydrate failed, using file store: ${err.message}`);
        }
    }

    initialized = true;
}

function persist() {
    const store = loadStore();
    store.meta.updatedAt = nowIso();
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2));
    datastores.queueJsonStoreSave(ADMIN_STORE_KEY, store);
}

function sanitizeUsername(username) {
    return (username || "").toString().trim().replace(/[^\w.\-]/g, "").toLowerCase();
}

function passwordToHash(password, salt) {
    return crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
}

function hasAdminUsers() {
    return Object.keys(loadStore().users).length > 0;
}

function registerAdmin(username, password) {
    const cleanUsername = sanitizeUsername(username);
    if (!cleanUsername) return { ok: false, error: "Username is required." };
    if (!password || password.length < 6) return { ok: false, error: "Password must be at least 6 characters." };

    const store = loadStore();
    const existing = Object.values(store.users).find((user) => user.username === cleanUsername);
    if (existing) return { ok: false, error: "Admin username already exists." };

    const id = `admin_${uuidv4().replace(/-/g, "")}`;
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = passwordToHash(password, salt);
    const now = nowIso();

    store.users[id] = {
        id: id,
        username: cleanUsername,
        passwordHash: hash,
        passwordSalt: salt,
        createdAt: now,
        lastLogin: null
    };
    persist();
    return {
        ok: true,
        user: sanitizeUser(store.users[id])
    };
}

function sanitizeUser(user) {
    if (!user) return null;
    return {
        id: user.id,
        username: user.username,
        createdAt: user.createdAt,
        lastLogin: user.lastLogin
    };
}

function authenticateAdmin(username, password) {
    const cleanUsername = sanitizeUsername(username);
    const store = loadStore();
    const user = Object.values(store.users).find((entry) => entry.username === cleanUsername);
    if (!user) return null;

    const attempted = passwordToHash(password || "", user.passwordSalt);
    if (attempted !== user.passwordHash) return null;

    user.lastLogin = nowIso();
    persist();
    return user;
}

function createAdminSession(userId, metadata = {}) {
    const store = loadStore();
    const user = store.users[userId];
    if (!user) return null;

    const token = crypto.randomBytes(32).toString("hex");
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + (ADMIN_SESSION_TTL_SECONDS * 1000)).toISOString();
    store.sessions[token] = {
        userId: userId,
        createdAt: createdAt,
        lastSeenAt: createdAt,
        expiresAt: expiresAt,
        userAgent: metadata.userAgent || ""
    };
    persist();
    return token;
}

function getAdminSession(token) {
    if (!token) return null;
    const store = loadStore();
    const session = store.sessions[token];
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
        delete store.sessions[token];
        persist();
        return null;
    }
    session.lastSeenAt = nowIso();
    persist();
    return session;
}

function getAdminUserByToken(token) {
    const session = getAdminSession(token);
    if (!session) return null;
    return loadStore().users[session.userId] || null;
}

function revokeAdminSession(token) {
    const store = loadStore();
    if (!store.sessions[token]) return false;
    delete store.sessions[token];
    persist();
    return true;
}

module.exports = {
    initializeAdminAuthStore,
    hasAdminUsers,
    registerAdmin,
    authenticateAdmin,
    createAdminSession,
    getAdminSession,
    getAdminUserByToken,
    revokeAdminSession,
    sanitizeUser
};
