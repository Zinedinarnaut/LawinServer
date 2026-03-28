const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { v4: uuidv4 } = require("uuid");
const datastores = require("./datastores.js");

const DB_DIR = path.join(__dirname, "..", "database");
const DB_FILE = path.join(DB_DIR, "lawin-db.json");
const PROFILE_DIR = path.join(__dirname, "..", "profiles");
const SEASON_DATA_FILE = path.join(__dirname, "..", "responses", "Athena", "SeasonData.json");
const MAIN_STORE_KEY = "lawin_main_state";

const SESSION_TTL_SECONDS = 60 * 60 * 8;
const CHAT_HISTORY_LIMIT = 200;

let cache = null;
let initialized = false;

function nowIso() {
    return new Date().toISOString();
}

function todayUtc() {
    return new Date().toISOString().slice(0, 10);
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function safeReadJSON(filePath, fallback = null) {
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    } catch (err) {
        return fallback;
    }
}

function safeWriteJSON(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function defaultPlayerData() {
    return {
        level: 1,
        xp: 0,
        vbucks: 0,
        battleStars: 0,
        battlePass: {
            purchased: false,
            tier: 1,
            xpBoost: 0,
            friendXpBoost: 0
        },
        inventory: [],
        stats: {
            kills: 0,
            matchesPlayed: 0,
            wins: 0,
            top10: 0
        },
        challenges: {
            date: "",
            entries: [],
            history: []
        },
        stw: {
            commanderLevel: 1,
            commanderXp: 0,
            researchPoints: 0,
            wallet: {
                gold: 0,
                reperk: 0,
                perkUpCommon: 0,
                perkUpUncommon: 0,
                perkUpRare: 0,
                perkUpEpic: 0,
                perkUpLegendary: 0,
                rain: 0,
                lightning: 0,
                eye: 0,
                stormShard: 0,
                rareFlux: 0,
                epicFlux: 0,
                legendaryFlux: 0,
                weaponVoucher: 0,
                heroVoucher: 0
            },
            missionStats: {
                missionsCompleted: 0,
                successfulMissions: 0,
                failedMissions: 0,
                husksEliminated: 0,
                survivorsRescued: 0,
                atlasDefended: 0
            },
            loadout: {
                favoriteHeroTemplateId: "",
                supportTeam: [],
                squadPowerRating: 1
            },
            inventory: []
        }
    };
}

function defaultServiceStatus() {
    return {
        lightswitch: {
            status: "UP",
            message: "Fortnite is online"
        },
        chat: {
            status: "UP",
            message: "Chat is online"
        },
        party: {
            status: "UP",
            message: "Party is online"
        },
        matchmaking: {
            status: "UP",
            message: "Matchmaking is online"
        }
    };
}

function defaultDb() {
    const now = nowIso();

    return {
        meta: {
            schemaVersion: 1,
            createdAt: now,
            updatedAt: now
        },
        settings: {
            matchmaking: {
                botsPerMatch: 30,
                maxPublicPlayers: 100,
                region: "NAE",
                subregion: "NAE"
            },
            stwMatchmaking: {
                maxPlayers: 4,
                fillTeam: true,
                autoStartSeconds: 8,
                region: "NAE",
                subregion: "NAE"
            },
            stwEconomy: {
                commanderXpMultiplier: 1,
                resourceMultiplier: 1,
                goldMultiplier: 1
            },
            hostOrchestrator: {
                enabled: false,
                dryRun: true,
                mode: "local_script",
                provider: "project_reboot",
                remoteBaseUrl: "",
                autoLaunchBr: false,
                autoLaunchStw: true
            },
            map: {
                imageUrl: "",
                markers: []
            },
            lootSpawns: []
        },
        serviceStatus: defaultServiceStatus(),
        news: {
            loginMessage: null,
            motd: [],
            battleroyalenews: [],
            savetheworldnews: []
        },
        accounts: {},
        sessions: {},
        parties: {},
        stwSessions: {},
        hostSessions: {},
        chat: {
            global: []
        }
    };
}

function ensureShape(db) {
    if (!db.meta) db.meta = {};
    if (!db.meta.schemaVersion) db.meta.schemaVersion = 1;
    if (!db.meta.createdAt) db.meta.createdAt = nowIso();
    if (!db.meta.updatedAt) db.meta.updatedAt = nowIso();
    if (!db.settings) db.settings = defaultDb().settings;
    if (!db.settings.matchmaking) db.settings.matchmaking = defaultDb().settings.matchmaking;
    if (!db.settings.stwMatchmaking) db.settings.stwMatchmaking = defaultDb().settings.stwMatchmaking;
    if (!db.settings.stwEconomy) db.settings.stwEconomy = defaultDb().settings.stwEconomy;
    if (!db.settings.hostOrchestrator) db.settings.hostOrchestrator = defaultDb().settings.hostOrchestrator;
    if (!db.settings.map) db.settings.map = defaultDb().settings.map;
    if (!Array.isArray(db.settings.map.markers)) db.settings.map.markers = [];
    if (!Array.isArray(db.settings.lootSpawns)) db.settings.lootSpawns = [];
    if (!db.serviceStatus) db.serviceStatus = defaultServiceStatus();
    if (!db.news) db.news = defaultDb().news;
    if (!db.accounts) db.accounts = {};
    if (!db.sessions) db.sessions = {};
    if (!db.parties) db.parties = {};
    if (!db.stwSessions) db.stwSessions = {};
    if (!db.hostSessions) db.hostSessions = {};
    if (!db.chat) db.chat = { global: [] };
    if (!Array.isArray(db.chat.global)) db.chat.global = [];
}

function loadDb() {
    if (cache) return cache;

    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

    if (!fs.existsSync(DB_FILE)) {
        cache = defaultDb();
        safeWriteJSON(DB_FILE, cache);
        return cache;
    }

    const parsed = safeReadJSON(DB_FILE, defaultDb());
    cache = parsed || defaultDb();
    ensureShape(cache);
    return cache;
}

async function initializePersistenceStore() {
    if (initialized) return;
    const local = loadDb();

    if (datastores.isPostgresReady()) {
        try {
            const remote = await datastores.loadJsonStore(MAIN_STORE_KEY);
            if (remote && typeof remote === "object") {
                cache = remote;
                ensureShape(cache);
                safeWriteJSON(DB_FILE, cache);
            } else {
                await datastores.saveJsonStore(MAIN_STORE_KEY, local);
            }
        } catch (err) {
            console.log(`[lawin] persistence postgres hydrate failed, using file store: ${err.message}`);
        }
    }

    initialized = true;
}

function persist() {
    const db = loadDb();
    db.meta.updatedAt = nowIso();
    safeWriteJSON(DB_FILE, db);
    datastores.queueJsonStoreSave(MAIN_STORE_KEY, db);
}

function sanitizeName(value, fallback = "Player") {
    const source = (value || "").toString().trim();
    if (!source) return fallback;
    const cleaned = source.replace(/[^\w.\-]/g, "");
    return cleaned.slice(0, 32) || fallback;
}

function normalizeName(value) {
    return sanitizeName(value, "").toLowerCase();
}

function normalizeIdentifier(value) {
    const source = (value || "").toString().trim();
    if (!source) return "";
    if (source.startsWith("lawin_")) return source;
    if (source.includes("@")) {
        return source.split("@")[0];
    }
    return source;
}

function passwordToHash(password, salt) {
    return crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
}

function createAccountObject({ username, password = "", displayName = "", email = "" }) {
    const cleanUsername = sanitizeName(username || displayName || email.split("@")[0], "Player");
    const cleanDisplayName = sanitizeName(displayName || cleanUsername, cleanUsername);
    const normalizedEmail = (email || `${cleanUsername}@lawin.local`).toLowerCase();
    const id = `lawin_${uuidv4().replace(/-/g, "")}`;
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = password ? passwordToHash(password, salt) : "";
    const createdAt = nowIso();

    return {
        id: id,
        username: cleanUsername,
        usernameLower: cleanUsername.toLowerCase(),
        displayName: cleanDisplayName,
        email: normalizedEmail,
        passwordHash: hash,
        passwordSalt: password ? salt : "",
        createdAt: createdAt,
        lastLogin: createdAt,
        friends: [],
        blocked: [],
        playerData: defaultPlayerData()
    };
}

function listAccountsRaw() {
    return Object.values(loadDb().accounts);
}

function listAccounts() {
    return listAccountsRaw().map((account) => sanitizeAccount(account));
}

function sanitizeAccount(account) {
    if (!account) return null;
    return {
        id: account.id,
        username: account.username,
        displayName: account.displayName,
        email: account.email,
        createdAt: account.createdAt,
        lastLogin: account.lastLogin,
        friendsCount: Array.isArray(account.friends) ? account.friends.length : 0
    };
}

function findAccountById(accountId) {
    if (!accountId) return null;
    return loadDb().accounts[accountId] || null;
}

function findAccountByIdentifier(identifier) {
    if (!identifier) return null;
    const rawValue = identifier.toString().trim();
    const value = normalizeIdentifier(rawValue);
    const rawLowered = rawValue.toLowerCase();
    const lowered = value.toLowerCase();
    return listAccountsRaw().find((account) => {
        if (account.id === value) return true;
        if ((account.id || "").toLowerCase() === rawLowered) return true;
        if ((account.username || "").toLowerCase() === lowered) return true;
        if ((account.email || "").toLowerCase() === lowered) return true;
        if ((account.email || "").toLowerCase() === rawLowered) return true;
        if ((account.displayName || "").toLowerCase() === lowered) return true;
        return false;
    }) || null;
}

function ensureAccount(identifier, displayName = "") {
    const existing = findAccountByIdentifier(identifier);
    if (existing) return existing;

    const db = loadDb();
    const normalizedIdentifier = normalizeIdentifier(identifier) || identifier;
    const account = createAccountObject({
        username: normalizedIdentifier,
        displayName: displayName || normalizedIdentifier
    });
    db.accounts[account.id] = account;
    persist();
    return account;
}

function findPreferredPlayableAccount() {
    const candidates = listAccountsRaw().filter((account) => {
        const username = (account.username || "").toLowerCase();
        if (!username) return false;
        if (username === "lawinserver") return false;
        if (username === "player") return false;
        if (username === "playerprojectreboot.dev") return false;
        if (/^host\d+$/.test(username)) return false;
        return true;
    });

    if (candidates.length === 0) return null;

    candidates.sort((left, right) => {
        const leftTime = Date.parse(left.lastLogin || left.createdAt || "1970-01-01T00:00:00.000Z");
        const rightTime = Date.parse(right.lastLogin || right.createdAt || "1970-01-01T00:00:00.000Z");
        return rightTime - leftTime;
    });

    return candidates[0] || null;
}

function registerAccount({ username, password = "", displayName = "", email = "" }) {
    const normalizedUsername = normalizeName(username);
    const normalizedEmail = (email || "").toLowerCase();
    if (!normalizedUsername) {
        return { ok: false, error: "Username is required." };
    }

    const accountByName = listAccountsRaw().find((account) => account.usernameLower === normalizedUsername);
    if (accountByName) {
        return { ok: false, error: "Username already exists." };
    }

    if (normalizedEmail) {
        const accountByEmail = listAccountsRaw().find((account) => (account.email || "").toLowerCase() === normalizedEmail);
        if (accountByEmail) {
            return { ok: false, error: "Email already exists." };
        }
    }

    const db = loadDb();
    const account = createAccountObject({ username, password, displayName, email });
    db.accounts[account.id] = account;
    persist();
    return { ok: true, account: account };
}

function authenticateAccount(identifier, password = "") {
    const account = findAccountByIdentifier(identifier);
    if (!account) return null;

    if (!account.passwordHash) {
        account.lastLogin = nowIso();
        persist();
        return account;
    }

    const attemptedHash = passwordToHash(password, account.passwordSalt);
    if (attemptedHash !== account.passwordHash) return null;

    account.lastLogin = nowIso();
    persist();
    return account;
}

function createSession(accountId, metadata = {}) {
    const account = findAccountById(accountId);
    if (!account) return null;

    const db = loadDb();
    const token = crypto.randomBytes(32).toString("hex");
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + (SESSION_TTL_SECONDS * 1000)).toISOString();

    db.sessions[token] = {
        accountId: account.id,
        createdAt: createdAt,
        lastSeenAt: createdAt,
        expiresAt: expiresAt,
        clientId: metadata.clientId || "lawinsclientidlol",
        deviceId: metadata.deviceId || "lawinsdeviceidlol"
    };

    persist();
    return token;
}

function getSession(token) {
    if (!token) return null;
    const db = loadDb();
    const session = db.sessions[token];
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
        delete db.sessions[token];
        persist();
        return null;
    }
    session.lastSeenAt = nowIso();
    persist();
    return session;
}

function deleteSession(token) {
    const db = loadDb();
    if (!db.sessions[token]) return false;
    delete db.sessions[token];
    persist();
    return true;
}

function deleteSessionsForAccount(accountId) {
    const db = loadDb();
    let changed = false;
    for (const token of Object.keys(db.sessions)) {
        if (db.sessions[token].accountId === accountId) {
            delete db.sessions[token];
            changed = true;
        }
    }
    if (changed) persist();
    return changed;
}

function getAccountByToken(token) {
    const session = getSession(token);
    if (!session) return null;
    return findAccountById(session.accountId);
}

function normalizeServiceValue(value, fallbackMessage) {
    if (typeof value === "string") {
        return {
            status: value.toUpperCase() === "DOWN" ? "DOWN" : "UP",
            message: fallbackMessage
        };
    }
    if (!value || typeof value !== "object") {
        return {
            status: "UP",
            message: fallbackMessage
        };
    }
    return {
        status: (value.status || "UP").toUpperCase() === "DOWN" ? "DOWN" : "UP",
        message: value.message || fallbackMessage
    };
}

function getServiceStatus() {
    const db = loadDb();
    ensureShape(db);
    return clone(db.serviceStatus);
}

function updateServiceStatus(partial = {}) {
    const db = loadDb();
    const current = getServiceStatus();
    const next = {
        lightswitch: normalizeServiceValue(partial.lightswitch || current.lightswitch, "Fortnite is online"),
        chat: normalizeServiceValue(partial.chat || current.chat, "Chat is online"),
        party: normalizeServiceValue(partial.party || current.party, "Party is online"),
        matchmaking: normalizeServiceValue(partial.matchmaking || current.matchmaking, "Matchmaking is online")
    };
    db.serviceStatus = next;
    persist();
    return clone(next);
}

function getMatchmakingSettings() {
    return clone(loadDb().settings.matchmaking);
}

function updateMatchmakingSettings(nextSettings = {}) {
    const db = loadDb();
    const current = db.settings.matchmaking;
    current.botsPerMatch = clampNumber(nextSettings.botsPerMatch, 0, 99, current.botsPerMatch);
    current.maxPublicPlayers = clampNumber(nextSettings.maxPublicPlayers, 1, 220, current.maxPublicPlayers);
    current.region = sanitizeName(nextSettings.region || current.region || "NAE", "NAE").toUpperCase();
    current.subregion = sanitizeName(nextSettings.subregion || current.subregion || "NAE", "NAE").toUpperCase();
    persist();
    return clone(current);
}

function getStwMatchmakingSettings() {
    return clone(loadDb().settings.stwMatchmaking);
}

function updateStwMatchmakingSettings(nextSettings = {}) {
    const db = loadDb();
    ensureShape(db);
    const current = db.settings.stwMatchmaking;
    current.maxPlayers = clampNumber(nextSettings.maxPlayers, 1, 4, current.maxPlayers);
    current.fillTeam = typeof nextSettings.fillTeam === "boolean" ? nextSettings.fillTeam : current.fillTeam;
    current.autoStartSeconds = clampNumber(nextSettings.autoStartSeconds, 0, 120, current.autoStartSeconds);
    current.region = sanitizeName(nextSettings.region || current.region || "NAE", "NAE").toUpperCase();
    current.subregion = sanitizeName(nextSettings.subregion || current.subregion || "NAE", "NAE").toUpperCase();
    persist();
    return clone(current);
}

function getMapConfig() {
    return clone(loadDb().settings.map);
}

function updateMapConfig(nextConfig = {}) {
    const db = loadDb();
    if (typeof nextConfig.imageUrl === "string") {
        db.settings.map.imageUrl = nextConfig.imageUrl;
    }
    if (Array.isArray(nextConfig.markers)) {
        db.settings.map.markers = nextConfig.markers;
    }
    persist();
    return clone(db.settings.map);
}

function getLootSpawns() {
    return clone(loadDb().settings.lootSpawns);
}

function updateLootSpawns(spawns = []) {
    const db = loadDb();
    db.settings.lootSpawns = Array.isArray(spawns) ? spawns : [];
    persist();
    return clone(db.settings.lootSpawns);
}

function getNews() {
    return clone(loadDb().news);
}

function setLoginMessage(message = null) {
    const db = loadDb();
    db.news.loginMessage = message;
    persist();
    return db.news.loginMessage;
}

function upsertNewsEntry(channel, entry = {}) {
    const db = loadDb();
    if (!db.news[channel] || !Array.isArray(db.news[channel])) {
        return null;
    }

    const id = entry.id || `news_${uuidv4().replace(/-/g, "")}`;
    const payload = {
        id: id,
        title: entry.title || "Custom News",
        body: entry.body || "",
        image: entry.image || "",
        adspace: entry.adspace || "CUSTOM",
        tabTitleOverride: entry.tabTitleOverride || "Custom",
        websiteURL: entry.websiteURL || "",
        enabled: entry.enabled !== false,
        createdAt: entry.createdAt || nowIso()
    };

    const index = db.news[channel].findIndex((item) => item.id === id);
    if (index === -1) db.news[channel].unshift(payload);
    else db.news[channel][index] = payload;
    persist();
    return clone(payload);
}

function removeNewsEntry(channel, id) {
    const db = loadDb();
    if (!db.news[channel] || !Array.isArray(db.news[channel])) return false;
    const index = db.news[channel].findIndex((item) => item.id === id);
    if (index === -1) return false;
    db.news[channel].splice(index, 1);
    persist();
    return true;
}

function seedDefaultNews(options = {}) {
    const db = loadDb();
    let changed = false;

    if (!db.news.loginMessage) {
        db.news.loginMessage = options.loginMessage || "Welcome to your custom Lawin server.";
        changed = true;
    }

    if (Array.isArray(db.news.battleroyalenews) && db.news.battleroyalenews.length === 0) {
        db.news.battleroyalenews.push({
            id: "news_default_br",
            title: options.brTitle || "Custom BR News Active",
            body: options.brBody || "Your backend-powered news feed is live.",
            image: options.brImage || "",
            adspace: "CUSTOM",
            tabTitleOverride: "Custom",
            websiteURL: options.brWebsiteURL || "",
            enabled: true,
            createdAt: nowIso()
        });
        changed = true;
    }

    if (Array.isArray(db.news.motd) && db.news.motd.length === 0) {
        db.news.motd.push({
            id: "news_default_motd",
            title: options.motdTitle || "Welcome Back",
            body: options.motdBody || "Custom MOTD is now managed by your Lawin backend.",
            image: options.motdImage || "",
            adspace: "CUSTOM",
            tabTitleOverride: "Custom",
            websiteURL: options.motdWebsiteURL || "",
            enabled: true,
            createdAt: nowIso()
        });
        changed = true;
    }

    if (changed) persist();
    return clone(db.news);
}

function toDailyChallenges() {
    return [
        {
            id: "daily_elims",
            name: "Get eliminations",
            metric: "kills",
            target: 10,
            progress: 0,
            claimed: false,
            rewards: {
                xp: 5000,
                vbucks: 100,
                battleStars: 5
            }
        },
        {
            id: "daily_top10",
            name: "Place Top 10",
            metric: "top10",
            target: 3,
            progress: 0,
            claimed: false,
            rewards: {
                xp: 4000,
                vbucks: 75,
                battleStars: 4
            }
        },
        {
            id: "daily_play_matches",
            name: "Play matches",
            metric: "matchesPlayed",
            target: 5,
            progress: 0,
            claimed: false,
            rewards: {
                xp: 3500,
                vbucks: 50,
                battleStars: 3
            }
        }
    ];
}

function ensureChallenges(account) {
    if (!account.playerData) account.playerData = defaultPlayerData();
    if (!account.playerData.challenges) account.playerData.challenges = defaultPlayerData().challenges;
    const today = todayUtc();
    if (account.playerData.challenges.date !== today) {
        account.playerData.challenges = {
            date: today,
            entries: toDailyChallenges(),
            history: account.playerData.challenges.history || []
        };
    }
    return account.playerData.challenges.entries;
}

function ensureStwState(account) {
    if (!account.playerData) account.playerData = defaultPlayerData();
    if (!account.playerData.stw || typeof account.playerData.stw !== "object") {
        account.playerData.stw = defaultPlayerData().stw;
        return account.playerData.stw;
    }

    const stw = account.playerData.stw;
    const defaults = defaultPlayerData().stw;

    if (typeof stw.commanderLevel !== "number" || stw.commanderLevel < 1) stw.commanderLevel = defaults.commanderLevel;
    if (typeof stw.commanderXp !== "number" || stw.commanderXp < 0) stw.commanderXp = defaults.commanderXp;
    if (typeof stw.researchPoints !== "number" || stw.researchPoints < 0) stw.researchPoints = defaults.researchPoints;
    if (!stw.wallet || typeof stw.wallet !== "object") stw.wallet = clone(defaults.wallet);
    if (!stw.missionStats || typeof stw.missionStats !== "object") stw.missionStats = clone(defaults.missionStats);
    if (!stw.loadout || typeof stw.loadout !== "object") stw.loadout = clone(defaults.loadout);
    if (!Array.isArray(stw.inventory)) stw.inventory = [];

    for (const key of Object.keys(defaults.wallet)) {
        if (typeof stw.wallet[key] !== "number" || stw.wallet[key] < 0) stw.wallet[key] = 0;
    }

    for (const key of Object.keys(defaults.missionStats)) {
        if (typeof stw.missionStats[key] !== "number" || stw.missionStats[key] < 0) stw.missionStats[key] = 0;
    }

    if (typeof stw.loadout.favoriteHeroTemplateId !== "string") stw.loadout.favoriteHeroTemplateId = "";
    if (!Array.isArray(stw.loadout.supportTeam)) stw.loadout.supportTeam = [];
    if (typeof stw.loadout.squadPowerRating !== "number" || stw.loadout.squadPowerRating < 1) stw.loadout.squadPowerRating = 1;

    return stw;
}

function getStwEconomySettings() {
    const db = loadDb();
    ensureShape(db);
    return clone(db.settings.stwEconomy);
}

function updateStwEconomySettings(nextSettings = {}) {
    const db = loadDb();
    ensureShape(db);
    const current = db.settings.stwEconomy;
    current.commanderXpMultiplier = clampNumber(nextSettings.commanderXpMultiplier, 0.1, 10, current.commanderXpMultiplier);
    current.resourceMultiplier = clampNumber(nextSettings.resourceMultiplier, 0.1, 10, current.resourceMultiplier);
    current.goldMultiplier = clampNumber(nextSettings.goldMultiplier, 0.1, 10, current.goldMultiplier);
    persist();
    return clone(current);
}

function getHostOrchestratorSettings() {
    const db = loadDb();
    ensureShape(db);
    return clone(db.settings.hostOrchestrator);
}

function updateHostOrchestratorSettings(nextSettings = {}) {
    const db = loadDb();
    ensureShape(db);
    const current = db.settings.hostOrchestrator;

    if (typeof nextSettings.enabled === "boolean") current.enabled = nextSettings.enabled;
    if (typeof nextSettings.dryRun === "boolean") current.dryRun = nextSettings.dryRun;
    if (typeof nextSettings.autoLaunchBr === "boolean") current.autoLaunchBr = nextSettings.autoLaunchBr;
    if (typeof nextSettings.autoLaunchStw === "boolean") current.autoLaunchStw = nextSettings.autoLaunchStw;

    if (typeof nextSettings.mode === "string") {
        const mode = sanitizeName(nextSettings.mode, current.mode || "local_script").toLowerCase();
        current.mode = mode || current.mode || "local_script";
    }

    if (typeof nextSettings.provider === "string") {
        const provider = sanitizeName(nextSettings.provider, current.provider || "project_reboot").toLowerCase();
        current.provider = provider || current.provider || "project_reboot";
    }

    if (typeof nextSettings.remoteBaseUrl === "string") {
        current.remoteBaseUrl = nextSettings.remoteBaseUrl.trim();
    }

    persist();
    return clone(current);
}

function createHostSession(payload = {}) {
    const db = loadDb();
    ensureShape(db);
    const id = `host_${uuidv4().replace(/-/g, "")}`;
    const now = nowIso();

    const session = {
        id: id,
        mode: (payload.mode || "STW").toString().toUpperCase() === "BR" ? "BR" : "STW",
        provider: sanitizeName(payload.provider || "project_reboot", "project_reboot").toLowerCase(),
        status: sanitizeName(payload.status || "QUEUED", "QUEUED").toUpperCase(),
        source: sanitizeName(payload.source || "manual", "manual").toLowerCase(),
        accountId: payload.accountId || "",
        ownerId: payload.ownerId || "",
        stwSessionId: payload.stwSessionId || "",
        missionId: payload.missionId || "",
        playlistName: payload.playlistName || "",
        hostAddress: payload.hostAddress || "",
        hostPort: Number(payload.hostPort || 0),
        processId: Number(payload.processId || 0),
        processCommand: payload.processCommand || "",
        notes: payload.notes || "",
        metadata: (payload.metadata && typeof payload.metadata === "object") ? payload.metadata : {},
        createdAt: now,
        updatedAt: now,
        startedAt: payload.startedAt || null,
        endedAt: payload.endedAt || null
    };

    db.hostSessions[id] = session;
    persist();
    return clone(session);
}

function getHostSession(sessionId) {
    if (!sessionId) return null;
    const db = loadDb();
    ensureShape(db);
    const session = db.hostSessions[sessionId];
    return session ? clone(session) : null;
}

function updateHostSession(sessionId, patch = {}) {
    const db = loadDb();
    ensureShape(db);
    const session = db.hostSessions[sessionId];
    if (!session) return null;

    const mutableKeys = [
        "status",
        "hostAddress",
        "hostPort",
        "processId",
        "processCommand",
        "notes",
        "startedAt",
        "endedAt"
    ];

    for (const key of mutableKeys) {
        if (patch[key] === undefined) continue;
        session[key] = patch[key];
    }

    if (patch.metadata && typeof patch.metadata === "object") {
        session.metadata = { ...(session.metadata || {}), ...patch.metadata };
    }

    if (patch.status && typeof patch.status === "string") {
        session.status = sanitizeName(patch.status, session.status || "QUEUED").toUpperCase();
    }

    session.updatedAt = nowIso();
    persist();
    return clone(session);
}

function listHostSessions(options = {}) {
    const db = loadDb();
    ensureShape(db);
    let sessions = Object.values(db.hostSessions || {});

    if (options.mode) {
        const mode = options.mode.toString().toUpperCase();
        sessions = sessions.filter((session) => session.mode === mode);
    }

    if (options.status) {
        const status = options.status.toString().toUpperCase();
        sessions = sessions.filter((session) => session.status === status);
    }

    sessions.sort((left, right) => Date.parse(right.createdAt || 0) - Date.parse(left.createdAt || 0));
    const limit = clampNumber(options.limit, 1, 500, 100);
    return clone(sessions.slice(0, limit));
}

function applyStwRewards(account, rewards = {}) {
    const stw = ensureStwState(account);
    const economy = getStwEconomySettings();

    const commanderXp = Math.floor(clampNumber(rewards.commanderXp, 0, Number.MAX_SAFE_INTEGER, 0) * economy.commanderXpMultiplier);
    const researchPoints = clampNumber(rewards.researchPoints, 0, Number.MAX_SAFE_INTEGER, 0);
    const gold = Math.floor(clampNumber(rewards.gold, 0, Number.MAX_SAFE_INTEGER, 0) * economy.goldMultiplier);
    const resourceMultiplier = economy.resourceMultiplier;

    stw.commanderXp += commanderXp;
    stw.researchPoints += researchPoints;
    stw.wallet.gold += gold;

    const scaledWalletRewards = {
        reperk: rewards.reperk,
        perkUpCommon: rewards.perkUpCommon,
        perkUpUncommon: rewards.perkUpUncommon,
        perkUpRare: rewards.perkUpRare,
        perkUpEpic: rewards.perkUpEpic,
        perkUpLegendary: rewards.perkUpLegendary,
        rain: rewards.rain,
        lightning: rewards.lightning,
        eye: rewards.eye,
        stormShard: rewards.stormShard,
        rareFlux: rewards.rareFlux,
        epicFlux: rewards.epicFlux,
        legendaryFlux: rewards.legendaryFlux,
        weaponVoucher: rewards.weaponVoucher,
        heroVoucher: rewards.heroVoucher
    };

    for (const [walletKey, rawValue] of Object.entries(scaledWalletRewards)) {
        const amount = Math.floor(clampNumber(rawValue, 0, Number.MAX_SAFE_INTEGER, 0) * resourceMultiplier);
        if (amount > 0) stw.wallet[walletKey] = (stw.wallet[walletKey] || 0) + amount;
    }

    const commanderXpPerLevel = 5000;
    while (stw.commanderXp >= commanderXpPerLevel) {
        stw.commanderXp -= commanderXpPerLevel;
        stw.commanderLevel += 1;
    }

    const itemTemplateId = rewards.itemTemplateId;
    const itemQuantity = clampNumber(rewards.itemQuantity, 1, Number.MAX_SAFE_INTEGER, 1);
    if (itemTemplateId) {
        const existing = stw.inventory.find((item) => item.templateId === itemTemplateId);
        if (existing) existing.quantity += itemQuantity;
        else stw.inventory.push({ templateId: itemTemplateId, quantity: itemQuantity });
    }

    return clone(stw);
}

function applyRewards(account, rewards = {}) {
    if (!account.playerData) account.playerData = defaultPlayerData();
    const playerData = account.playerData;

    const xp = clampNumber(rewards.xp, 0, Number.MAX_SAFE_INTEGER, 0);
    const vbucks = clampNumber(rewards.vbucks, 0, Number.MAX_SAFE_INTEGER, 0);
    const battleStars = clampNumber(rewards.battleStars, 0, Number.MAX_SAFE_INTEGER, 0);
    const itemTemplateId = rewards.itemTemplateId;
    const itemQuantity = clampNumber(rewards.itemQuantity, 1, Number.MAX_SAFE_INTEGER, 1);

    playerData.xp += xp;
    playerData.vbucks += vbucks;
    playerData.battleStars += battleStars;

    const xpPerLevel = 10000;
    while (playerData.xp >= xpPerLevel) {
        playerData.xp -= xpPerLevel;
        playerData.level += 1;
    }

    if (itemTemplateId) {
        const existing = playerData.inventory.find((item) => item.templateId === itemTemplateId);
        if (existing) existing.quantity += itemQuantity;
        else playerData.inventory.push({ templateId: itemTemplateId, quantity: itemQuantity });
    }

    if (vbucks > 0) {
        addVbucksToSharedProfile(vbucks);
    }
}

function trackChallenges(accountId, payload = {}) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return null;

    const killsDelta = clampNumber(payload.kills, 0, Number.MAX_SAFE_INTEGER, 0);
    const placement = clampNumber(payload.placement, 0, Number.MAX_SAFE_INTEGER, 0);
    const playedMatch = payload.matchPlayed !== false;
    const wonMatch = payload.won === true || placement === 1;

    if (!account.playerData) account.playerData = defaultPlayerData();
    const stats = account.playerData.stats || defaultPlayerData().stats;
    account.playerData.stats = stats;

    stats.kills += killsDelta;
    if (playedMatch) stats.matchesPlayed += 1;
    if (wonMatch) stats.wins += 1;
    if (placement > 0 && placement <= 10) stats.top10 += 1;

    const challenges = ensureChallenges(account);
    for (const challenge of challenges) {
        if (challenge.claimed) continue;
        switch (challenge.metric) {
            case "kills":
                challenge.progress = Math.min(challenge.target, challenge.progress + killsDelta);
                break;
            case "top10":
                if (placement > 0 && placement <= 10) {
                    challenge.progress = Math.min(challenge.target, challenge.progress + 1);
                }
                break;
            case "matchesPlayed":
                if (playedMatch) {
                    challenge.progress = Math.min(challenge.target, challenge.progress + 1);
                }
                break;
        }
    }

    persist();
    return {
        account: sanitizeAccount(account),
        stats: clone(account.playerData.stats),
        challenges: clone(challenges)
    };
}

function claimChallenge(accountId, challengeId) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return { ok: false, error: "Account not found." };

    const challenges = ensureChallenges(account);
    const challenge = challenges.find((entry) => entry.id === challengeId);
    if (!challenge) return { ok: false, error: "Challenge not found." };
    if (challenge.claimed) return { ok: false, error: "Challenge already claimed." };
    if (challenge.progress < challenge.target) return { ok: false, error: "Challenge is not complete yet." };

    challenge.claimed = true;
    applyRewards(account, challenge.rewards);

    account.playerData.challenges.history.unshift({
        id: challenge.id,
        claimedAt: nowIso(),
        rewards: challenge.rewards
    });

    persist();
    return {
        ok: true,
        challenge: clone(challenge),
        playerData: clone(account.playerData)
    };
}

function grantRewards(accountId, rewards = {}) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return { ok: false, error: "Account not found." };
    applyRewards(account, rewards);
    persist();
    return {
        ok: true,
        playerData: clone(account.playerData)
    };
}

function getPlayerSnapshot(accountId) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return null;
    ensureChallenges(account);
    ensureStwState(account);
    persist();
    return {
        account: sanitizeAccount(account),
        playerData: clone(account.playerData)
    };
}

function addFriend(accountId, targetIdentifier) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return { ok: false, error: "Account not found." };
    const target = ensureAccount(targetIdentifier);
    if (target.id === account.id) return { ok: false, error: "Cannot add yourself." };

    if (!Array.isArray(account.friends)) account.friends = [];
    if (!Array.isArray(target.friends)) target.friends = [];

    const now = nowIso();
    if (!account.friends.find((friend) => friend.accountId === target.id)) {
        account.friends.push({
            accountId: target.id,
            displayName: target.displayName,
            created: now,
            favorite: false
        });
    }
    if (!target.friends.find((friend) => friend.accountId === account.id)) {
        target.friends.push({
            accountId: account.id,
            displayName: account.displayName,
            created: now,
            favorite: false
        });
    }

    persist();
    return {
        ok: true,
        accountId: account.id,
        targetId: target.id
    };
}

function removeFriend(accountId, targetIdentifier) {
    const account = findAccountByIdentifier(accountId);
    const target = findAccountByIdentifier(targetIdentifier);
    if (!account || !target) return { ok: false, error: "Account not found." };
    if (!Array.isArray(account.friends)) account.friends = [];
    if (!Array.isArray(target.friends)) target.friends = [];

    account.friends = account.friends.filter((friend) => friend.accountId !== target.id);
    target.friends = target.friends.filter((friend) => friend.accountId !== account.id);
    persist();
    return { ok: true };
}

function getFriends(accountId) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return [];
    if (!Array.isArray(account.friends)) account.friends = [];

    return account.friends.map((friend) => {
        const target = findAccountById(friend.accountId);
        return {
            accountId: friend.accountId,
            displayName: target ? target.displayName : friend.displayName,
            status: "ACCEPTED",
            direction: "OUTBOUND",
            created: friend.created,
            favorite: !!friend.favorite
        };
    });
}

function createParty(ownerIdentifier, meta = {}) {
    const owner = ensureAccount(ownerIdentifier);
    const db = loadDb();
    const id = `party_${uuidv4().replace(/-/g, "")}`;
    const now = nowIso();

    db.parties[id] = {
        id: id,
        ownerId: owner.id,
        createdAt: now,
        updatedAt: now,
        meta: meta,
        members: [
            {
                accountId: owner.id,
                displayName: owner.displayName,
                role: "CAPTAIN",
                joinedAt: now
            }
        ]
    };
    persist();
    void datastores.publish("lawin:party:events", {
        type: "party_created",
        partyId: id,
        party: clone(db.parties[id]),
        timestamp: nowIso()
    });
    return clone(db.parties[id]);
}

function getParty(partyId) {
    return clone(loadDb().parties[partyId] || null);
}

function joinParty(partyId, accountIdentifier) {
    const db = loadDb();
    const party = db.parties[partyId];
    if (!party) return { ok: false, error: "Party not found." };
    const account = ensureAccount(accountIdentifier);
    if (!party.members.find((member) => member.accountId === account.id)) {
        party.members.push({
            accountId: account.id,
            displayName: account.displayName,
            role: "MEMBER",
            joinedAt: nowIso()
        });
        party.updatedAt = nowIso();
        persist();
        void datastores.publish("lawin:party:events", {
            type: "party_member_joined",
            partyId: party.id,
            party: clone(party),
            accountId: account.id,
            timestamp: nowIso()
        });
    }
    return { ok: true, party: clone(party) };
}

function leaveParty(partyId, accountIdentifier) {
    const db = loadDb();
    const party = db.parties[partyId];
    if (!party) return { ok: false, error: "Party not found." };
    const account = findAccountByIdentifier(accountIdentifier);
    if (!account) return { ok: false, error: "Account not found." };

    party.members = party.members.filter((member) => member.accountId !== account.id);
    if (party.ownerId === account.id && party.members.length > 0) {
        party.ownerId = party.members[0].accountId;
        party.members[0].role = "CAPTAIN";
    }
    if (party.members.length === 0) {
        delete db.parties[partyId];
        void datastores.publish("lawin:party:events", {
            type: "party_deleted",
            partyId: partyId,
            accountId: account.id,
            timestamp: nowIso()
        });
    } else {
        party.updatedAt = nowIso();
        void datastores.publish("lawin:party:events", {
            type: "party_member_left",
            partyId: party.id,
            party: clone(party),
            accountId: account.id,
            timestamp: nowIso()
        });
    }
    persist();
    return { ok: true };
}

function listStwMissionSessions(options = {}) {
    const db = loadDb();
    ensureShape(db);
    let sessions = Object.values(db.stwSessions || {});

    if (options.status) {
        const normalizedStatus = options.status.toString().toUpperCase();
        sessions = sessions.filter((session) => session.status === normalizedStatus);
    }

    if (options.ownerId) {
        const owner = findAccountByIdentifier(options.ownerId);
        if (owner) {
            sessions = sessions.filter((session) => session.ownerId === owner.id);
        }
    }

    sessions.sort((left, right) => Date.parse(right.createdAt || 0) - Date.parse(left.createdAt || 0));
    const limit = clampNumber(options.limit, 1, 500, 100);
    return clone(sessions.slice(0, limit));
}

function getStwMissionSession(sessionId) {
    if (!sessionId) return null;
    const session = loadDb().stwSessions[sessionId];
    return session ? clone(session) : null;
}

function queueStwMission(ownerIdentifier, payload = {}) {
    const owner = ensureAccount(ownerIdentifier);
    const db = loadDb();
    ensureShape(db);
    const settings = getStwMatchmakingSettings();
    const now = nowIso();
    const sessionId = `stw_${uuidv4().replace(/-/g, "")}`;
    const maxPlayers = clampNumber(payload.maxPlayers, 1, 4, settings.maxPlayers || 4);

    const session = {
        id: sessionId,
        ownerId: owner.id,
        mode: "STW",
        status: "QUEUED",
        missionId: sanitizeName(payload.missionId || "mission_autogen", "mission_autogen"),
        theaterId: sanitizeName(payload.theaterId || "theater_stonewood", "theater_stonewood"),
        zoneName: sanitizeName(payload.zoneName || "Stonewood", "Stonewood"),
        difficulty: sanitizeName(payload.difficulty || "Normal", "Normal"),
        privacy: sanitizeName(payload.privacy || "PUBLIC", "PUBLIC").toUpperCase(),
        maxPlayers: maxPlayers,
        fillTeam: typeof payload.fillTeam === "boolean" ? payload.fillTeam : !!settings.fillTeam,
        region: sanitizeName(payload.region || settings.region || "NAE", "NAE").toUpperCase(),
        subregion: sanitizeName(payload.subregion || settings.subregion || "NAE", "NAE").toUpperCase(),
        createdAt: now,
        updatedAt: now,
        startedAt: null,
        endedAt: null,
        participants: [
            {
                accountId: owner.id,
                displayName: owner.displayName,
                joinedAt: now,
                stats: {
                    husksEliminated: 0,
                    survivorsRescued: 0,
                    buildingScore: 0,
                    combatScore: 0,
                    utilityScore: 0
                }
            }
        ],
        result: null
    };

    db.stwSessions[sessionId] = session;
    persist();

    void datastores.publish("lawin:stw:events", {
        type: "stw_session_queued",
        sessionId: sessionId,
        session: clone(session),
        timestamp: nowIso()
    });

    return clone(session);
}

function joinStwMission(sessionId, accountIdentifier) {
    const db = loadDb();
    ensureShape(db);
    const session = db.stwSessions[sessionId];
    if (!session) return { ok: false, error: "Session not found." };
    if (session.status !== "QUEUED") return { ok: false, error: "Session is not joinable." };

    const account = ensureAccount(accountIdentifier);
    if (session.participants.find((participant) => participant.accountId === account.id)) {
        return { ok: true, session: clone(session), alreadyJoined: true };
    }

    if (session.participants.length >= session.maxPlayers) {
        return { ok: false, error: "Session is full." };
    }

    session.participants.push({
        accountId: account.id,
        displayName: account.displayName,
        joinedAt: nowIso(),
        stats: {
            husksEliminated: 0,
            survivorsRescued: 0,
            buildingScore: 0,
            combatScore: 0,
            utilityScore: 0
        }
    });
    session.updatedAt = nowIso();
    persist();

    void datastores.publish("lawin:stw:events", {
        type: "stw_session_joined",
        sessionId: sessionId,
        accountId: account.id,
        session: clone(session),
        timestamp: nowIso()
    });

    return { ok: true, session: clone(session) };
}

function startStwMission(sessionId) {
    const db = loadDb();
    ensureShape(db);
    const session = db.stwSessions[sessionId];
    if (!session) return { ok: false, error: "Session not found." };
    if (session.status !== "QUEUED") return { ok: false, error: "Session already started." };

    session.status = "IN_PROGRESS";
    session.startedAt = nowIso();
    session.updatedAt = nowIso();
    persist();

    void datastores.publish("lawin:stw:events", {
        type: "stw_session_started",
        sessionId: sessionId,
        session: clone(session),
        timestamp: nowIso()
    });

    return { ok: true, session: clone(session) };
}

function completeStwMission(sessionId, payload = {}) {
    const db = loadDb();
    ensureShape(db);
    const session = db.stwSessions[sessionId];
    if (!session) return { ok: false, error: "Session not found." };
    if (session.status === "COMPLETED" || session.status === "FAILED") {
        return { ok: false, error: "Session already finalized." };
    }

    const success = payload.success !== false;
    const rewardsByAccount = (payload.rewardsByAccount && typeof payload.rewardsByAccount === "object") ? payload.rewardsByAccount : {};
    const statsByAccount = (payload.statsByAccount && typeof payload.statsByAccount === "object") ? payload.statsByAccount : {};
    const globalRewards = (payload.rewards && typeof payload.rewards === "object") ? payload.rewards : {};

    const applied = [];
    for (const participant of session.participants) {
        const account = findAccountByIdentifier(participant.accountId);
        if (!account) continue;
        const scopedRewards = rewardsByAccount[participant.accountId] || rewardsByAccount[account.username] || globalRewards;
        const stwState = applyStwRewards(account, scopedRewards || {});
        const stwStats = ensureStwState(account).missionStats;
        stwStats.missionsCompleted += 1;
        if (success) stwStats.successfulMissions += 1;
        else stwStats.failedMissions += 1;

        const participantStats = statsByAccount[participant.accountId] || {};
        stwStats.husksEliminated += clampNumber(participantStats.husksEliminated, 0, Number.MAX_SAFE_INTEGER, 0);
        stwStats.survivorsRescued += clampNumber(participantStats.survivorsRescued, 0, Number.MAX_SAFE_INTEGER, 0);
        stwStats.atlasDefended += clampNumber(participantStats.atlasDefended, 0, Number.MAX_SAFE_INTEGER, 0);

        applied.push({
            accountId: account.id,
            displayName: account.displayName,
            rewards: clone(scopedRewards || {}),
            stw: stwState
        });
    }

    session.status = success ? "COMPLETED" : "FAILED";
    session.endedAt = nowIso();
    session.updatedAt = nowIso();
    session.result = {
        success: success,
        summary: payload.summary || "",
        rewards: clone(globalRewards),
        completedAt: session.endedAt
    };

    persist();

    void datastores.publish("lawin:stw:events", {
        type: success ? "stw_session_completed" : "stw_session_failed",
        sessionId: sessionId,
        session: clone(session),
        timestamp: nowIso()
    });

    return {
        ok: true,
        session: clone(session),
        applied: applied
    };
}

function getStwProgress(accountId) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return null;
    const stw = ensureStwState(account);
    persist();
    return {
        account: sanitizeAccount(account),
        stw: clone(stw)
    };
}

function resetStwProgress(accountId, options = {}) {
    const account = findAccountByIdentifier(accountId);
    if (!account) return { ok: false, error: "Account not found." };
    const defaults = defaultPlayerData().stw;
    const clearSessions = options.clearSessions !== false;
    account.playerData = account.playerData || defaultPlayerData();
    account.playerData.stw = clone(defaults);

    let removedSessions = 0;
    if (clearSessions) {
        const db = loadDb();
        ensureShape(db);
        for (const [sessionId, session] of Object.entries(db.stwSessions || {})) {
            const ownerMatch = session && session.ownerId === account.id;
            const participantMatch = session
                && Array.isArray(session.participants)
                && session.participants.some((participant) => participant.accountId === account.id);
            if (ownerMatch || participantMatch) {
                delete db.stwSessions[sessionId];
                removedSessions += 1;
            }
        }
    }

    persist();
    return {
        ok: true,
        account: sanitizeAccount(account),
        stw: clone(account.playerData.stw),
        clearedSessions: removedSessions
    };
}

function addGlobalChatMessage(payload = {}) {
    const db = loadDb();
    const text = (payload.text || "").toString().trim();
    const from = sanitizeName(payload.from || "Server", "Server");
    if (!text) return null;

    const message = {
        id: `msg_${uuidv4().replace(/-/g, "")}`,
        from: from,
        text: text.slice(0, 500),
        createdAt: nowIso()
    };

    db.chat.global.push(message);
    if (db.chat.global.length > CHAT_HISTORY_LIMIT) {
        db.chat.global.splice(0, db.chat.global.length - CHAT_HISTORY_LIMIT);
    }
    persist();
    return clone(message);
}

function getGlobalChatMessages(limit = 50) {
    const max = clampNumber(limit, 1, CHAT_HISTORY_LIMIT, 50);
    const messages = loadDb().chat.global;
    return clone(messages.slice(Math.max(0, messages.length - max)));
}

function migrateLegacyAccounts(options = {}) {
    const resetProgress = options.resetProgress !== false;
    const candidates = new Set();

    const config = safeReadJSON(path.join(__dirname, "..", "Config", "config.json"), null);
    if (config && config.displayName) candidates.add(config.displayName);

    const iniConfig = fs.readFileSync(path.join(__dirname, "..", "Config", "config.ini"), "utf-8");
    const displayMatch = iniConfig.match(/displayName=(.*)/);
    if (displayMatch && displayMatch[1]) candidates.add(displayMatch[1].trim());

    const friends1 = safeReadJSON(path.join(__dirname, "..", "responses", "friendslist.json"), []);
    const friends2 = safeReadJSON(path.join(__dirname, "..", "responses", "friendslist2.json"), { friends: [] });
    for (const item of friends1) {
        if (item && item.accountId) candidates.add(item.accountId);
    }
    for (const item of (friends2.friends || [])) {
        if (item && item.accountId) candidates.add(item.accountId);
    }

    let created = 0;
    let updated = 0;
    for (const candidate of candidates) {
        if (!candidate) continue;
        const existing = findAccountByIdentifier(candidate);
        if (!existing) {
            ensureAccount(candidate, candidate);
            created += 1;
            continue;
        }
        if (resetProgress) {
            existing.playerData = defaultPlayerData();
            updated += 1;
        }
    }

    if (resetProgress) persist();
    return { created, reset: updated, totalCandidates: candidates.size };
}

function resetAllPlayerProgress() {
    const db = loadDb();
    let count = 0;
    for (const accountId of Object.keys(db.accounts)) {
        db.accounts[accountId].playerData = defaultPlayerData();
        count += 1;
    }
    db.parties = {};
    db.stwSessions = {};
    db.hostSessions = {};
    db.chat.global = [];
    persist();

    resetSeasonData();
    resetSharedProfileCurrency();

    return { resetAccounts: count };
}

function resetSeasonData() {
    const seasonData = safeReadJSON(SEASON_DATA_FILE, {});
    let changed = false;
    for (const key of Object.keys(seasonData)) {
        seasonData[key].battlePassPurchased = false;
        seasonData[key].battlePassTier = 1;
        seasonData[key].battlePassXPBoost = 0;
        seasonData[key].battlePassXPFriendBoost = 0;
        changed = true;
    }
    if (changed) safeWriteJSON(SEASON_DATA_FILE, seasonData);
}

function resetSharedProfileCurrency() {
    const commonCorePath = path.join(PROFILE_DIR, "common_core.json");
    const profile = safeReadJSON(commonCorePath, null);
    if (!profile || !profile.items) return;
    for (const key of Object.keys(profile.items)) {
        const item = profile.items[key];
        if (!item || !item.templateId) continue;
        if (item.templateId.toLowerCase() === "currency:mtxpurchased") {
            item.quantity = 0;
        }
    }
    safeWriteJSON(commonCorePath, profile);

    const profile0Path = path.join(PROFILE_DIR, "profile0.json");
    const profile0 = safeReadJSON(profile0Path, null);
    if (profile0 && profile0.items) {
        for (const key of Object.keys(profile0.items)) {
            const item = profile0.items[key];
            if (!item || !item.templateId) continue;
            if (item.templateId.toLowerCase() === "currency:mtxpurchased") {
                item.quantity = 0;
            }
        }
        safeWriteJSON(profile0Path, profile0);
    }
}

function addVbucksToSharedProfile(amount) {
    const value = clampNumber(amount, 0, Number.MAX_SAFE_INTEGER, 0);
    if (value <= 0) return;
    const commonCorePath = path.join(PROFILE_DIR, "common_core.json");
    const profile = safeReadJSON(commonCorePath, null);
    if (!profile || !profile.items) return;
    for (const key of Object.keys(profile.items)) {
        const item = profile.items[key];
        if (!item || !item.templateId) continue;
        if (item.templateId.toLowerCase() === "currency:mtxpurchased") {
            item.quantity = (item.quantity || 0) + value;
        }
    }
    safeWriteJSON(commonCorePath, profile);
}

function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, parsed));
}

module.exports = {
    initializePersistenceStore,
    loadDb,
    listAccounts,
    findAccountById,
    findAccountByIdentifier,
    findPreferredPlayableAccount,
    ensureAccount,
    registerAccount,
    authenticateAccount,
    sanitizeAccount,
    createSession,
    getSession,
    deleteSession,
    deleteSessionsForAccount,
    getAccountByToken,
    getServiceStatus,
    updateServiceStatus,
    getMatchmakingSettings,
    updateMatchmakingSettings,
    getStwMatchmakingSettings,
    updateStwMatchmakingSettings,
    getStwEconomySettings,
    updateStwEconomySettings,
    getHostOrchestratorSettings,
    updateHostOrchestratorSettings,
    createHostSession,
    getHostSession,
    updateHostSession,
    listHostSessions,
    getMapConfig,
    updateMapConfig,
    getLootSpawns,
    updateLootSpawns,
    getNews,
    setLoginMessage,
    upsertNewsEntry,
    removeNewsEntry,
    seedDefaultNews,
    trackChallenges,
    claimChallenge,
    grantRewards,
    getPlayerSnapshot,
    addFriend,
    removeFriend,
    getFriends,
    createParty,
    getParty,
    joinParty,
    leaveParty,
    listStwMissionSessions,
    getStwMissionSession,
    queueStwMission,
    joinStwMission,
    startStwMission,
    completeStwMission,
    getStwProgress,
    resetStwProgress,
    addGlobalChatMessage,
    getGlobalChatMessages,
    migrateLegacyAccounts,
    resetAllPlayerProgress,
    resetSeasonData,
    addVbucksToSharedProfile
};
