const fs = require("fs");
const path = require("path");

const LIVE_PROFILE_DIR = path.join(__dirname, "..", "profiles");
const DB_ROOT = path.join(__dirname, "..", "database");
const ACCOUNT_PROFILE_ROOT = path.join(DB_ROOT, "profiles");
const TEMPLATE_PROFILE_DIR = path.join(DB_ROOT, "profile-template");

let queue = Promise.resolve();

const STW_PROFILE_FILES = new Set([
    "campaign.json",
    "theater0.json",
    "outpost0.json",
    "profile0.json",
    "collection_book_people0.json",
    "collection_book_schematics0.json",
    "collections.json"
]);

const ATHENA_ALLOWED_PREFIXES = new Set([
    "CosmeticLocker",
    "CosmeticLoadout",
    "AthenaSeason",
    "AthenaRewardGraph",
    "ChallengeBundle",
    "Quest",
    "Token"
]);

function listProfileFiles(directory) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter((file) => file.endsWith(".json"));
}

function ensureDirectory(directory) {
    if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
}

function sanitizeAccountId(accountId) {
    return (accountId || "default").toString().replace(/[^\w.\-]/g, "_");
}

function shouldSanitizeProfiles() {
    const value = (process.env.LAWIN_FRESH_PROFILE_MODE || "1").toLowerCase();
    return value !== "0" && value !== "false" && value !== "off";
}

function readJSON(filePath) {
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    } catch (err) {
        return null;
    }
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function writeJSON(filePath, value) {
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function isFounderTemplateId(templateId) {
    const value = (templateId || "").toString().toLowerCase();
    if (!value) return false;
    if (value === "token:campaignaccess") return true;
    if (value === "token:founderchatunlock") return true;
    if (value.includes("founder")) return true;
    if (value.includes("founderspack")) return true;
    return false;
}

function collectFounderPreservationSnapshot(profile) {
    const snapshot = {
        items: [],
        founderDailySchedule: null
    };
    if (!profile || typeof profile !== "object") return snapshot;

    if (profile.items && typeof profile.items === "object") {
        for (const [itemId, item] of Object.entries(profile.items)) {
            const templateId = item && item.templateId ? String(item.templateId) : "";
            if (!isFounderTemplateId(templateId)) continue;
            snapshot.items.push({
                itemId: itemId,
                item: clone(item)
            });
        }
    }

    const founderDaily = profile
        && profile.stats
        && profile.stats.attributes
        && profile.stats.attributes.daily_rewards
        && profile.stats.attributes.daily_rewards.additionalSchedules
        && profile.stats.attributes.daily_rewards.additionalSchedules.founderspackdailyrewardtoken;

    if (founderDaily && typeof founderDaily === "object") {
        snapshot.founderDailySchedule = clone(founderDaily);
    }

    return snapshot;
}

function mergeFounderSnapshot(profile, snapshot) {
    if (!profile || typeof profile !== "object" || !snapshot) return profile;
    if (!profile.items || typeof profile.items !== "object") profile.items = {};

    const itemIds = Object.keys(profile.items);
    const templateIndex = new Map();
    for (const existingId of itemIds) {
        const existing = profile.items[existingId];
        const template = (existing && existing.templateId ? String(existing.templateId) : "").toLowerCase();
        if (template) templateIndex.set(template, existingId);
    }

    for (const entry of snapshot.items || []) {
        const incoming = entry.item;
        const template = (incoming && incoming.templateId ? String(incoming.templateId) : "").toLowerCase();
        if (!template) continue;

        const existingId = templateIndex.get(template);
        if (!existingId) {
            const preferredId = entry.itemId || `founder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            profile.items[preferredId] = clone(incoming);
            templateIndex.set(template, preferredId);
            continue;
        }

        const existing = profile.items[existingId];
        if (!existing || typeof existing !== "object") {
            profile.items[existingId] = clone(incoming);
            continue;
        }

        const existingQty = Number(existing.quantity);
        const incomingQty = Number(incoming.quantity);
        if (Number.isFinite(existingQty) && Number.isFinite(incomingQty)) {
            existing.quantity = Math.max(existingQty, incomingQty);
        }
    }

    if (snapshot.founderDailySchedule) {
        if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
        if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};
        if (!profile.stats.attributes.daily_rewards || typeof profile.stats.attributes.daily_rewards !== "object") {
            profile.stats.attributes.daily_rewards = {};
        }
        if (!profile.stats.attributes.daily_rewards.additionalSchedules || typeof profile.stats.attributes.daily_rewards.additionalSchedules !== "object") {
            profile.stats.attributes.daily_rewards.additionalSchedules = {};
        }
        profile.stats.attributes.daily_rewards.additionalSchedules.founderspackdailyrewardtoken = clone(snapshot.founderDailySchedule);
    }

    return profile;
}

function sanitizeStwProfileForFreshStart(fileName, profile, options = {}) {
    if (!profile || typeof profile !== "object") return profile;
    const flushStorage = options.flushStorage !== false;
    if (!profile.items || typeof profile.items !== "object") profile.items = {};

    const keepFounderOnly = fileName === "campaign.json" || fileName === "profile0.json";
    if (keepFounderOnly) {
        const filtered = {};
        for (const [itemId, item] of Object.entries(profile.items)) {
            if (!item || typeof item !== "object") continue;
            if (isFounderTemplateId(item.templateId)) {
                filtered[itemId] = item;
            }
        }
        profile.items = filtered;
    }

    if (fileName === "collection_book_people0.json" || fileName === "collection_book_schematics0.json" || fileName === "collections.json") {
        profile.items = {};
    }

    if (fileName === "campaign.json") {
        if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
        if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};
        const attrs = profile.stats.attributes;

        attrs.level = 1;
        attrs.xp = 0;
        attrs.xp_lost = 0;
        attrs.xp_overflow = 0;
        attrs.matches_played = 0;
        attrs.rewards_claimed_post_max_level = 0;
        attrs.legacy_research_points_spent = 0;
        attrs.packs_granted = 0;
        attrs.mission_alert_redemption_record = {};
        attrs.gameplay_stats = {};
        attrs.research_levels = {
            technology: 0,
            fortitude: 0,
            offense: 0,
            resistance: 0
        };
        attrs.node_costs = {
            research_node_default_page: {
                "Token:collectionresource_nodegatetoken01": 0
            },
            homebase_node_default_page: {
                "Token:homebasepoints": 0
            }
        };
        attrs.quest_manager = {
            dailyLoginInterval: "1970-01-01T00:00:00.000Z",
            dailyQuestRerolls: 1,
            questPoolStats: {
                poolStats: [],
                dailyLoginInterval: "1970-01-01T00:00:00.000Z",
                poolLockouts: {
                    poolLockouts: []
                }
            }
        };
        attrs.daily_rewards = {
            nextDefaultReward: 0,
            totalDaysLoggedIn: 0,
            lastClaimDate: "0001-01-01T00:00:00.000Z",
            additionalSchedules: {}
        };
    }

    if (fileName === "profile0.json") {
        if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
        if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};
        const attrs = profile.stats.attributes;
        attrs.level = 1;
        attrs.xp = 0;
        attrs.packs_granted = 0;
        attrs.gameplay_stats = {};
        attrs.mission_alert_redemption_record = {};
        attrs.node_costs = {
            research_node_default_page: {
                "Token:collectionresource_nodegatetoken01": 0
            },
            homebase_node_default_page: {
                "Token:homebasepoints": 0
            }
        };
        attrs.quest_manager = {
            dailyLoginInterval: "1970-01-01T00:00:00.000Z",
            dailyQuestRerolls: 1,
            questPoolStats: {
                poolStats: [],
                dailyLoginInterval: "1970-01-01T00:00:00.000Z",
                poolLockouts: {
                    poolLockouts: []
                }
            }
        };
        attrs.daily_rewards = {
            nextDefaultReward: 0,
            totalDaysLoggedIn: 0,
            lastClaimDate: "0001-01-01T00:00:00.000Z",
            additionalSchedules: {}
        };
    }

    if (flushStorage) {
        if (fileName === "theater0.json" || fileName === "outpost0.json") {
            profile.items = {};
        }
    }

    return profile;
}

function sanitizeAthenaProfile(profile) {
    if (!profile || typeof profile !== "object") return false;
    if (!profile.items || typeof profile.items !== "object") profile.items = {};
    if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
    if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};

    const nextItems = {};
    for (const [itemId, item] of Object.entries(profile.items)) {
        const templateId = item && item.templateId ? String(item.templateId) : "";
        const prefix = templateId.split(":")[0];
        if (ATHENA_ALLOWED_PREFIXES.has(prefix)) {
            nextItems[itemId] = item;
        }
    }

    profile.items = nextItems;

    const attrs = profile.stats.attributes;
    attrs.book_purchased = false;
    attrs.book_level = 1;
    attrs.season_match_boost = 0;
    attrs.season_friend_match_boost = 0;
    attrs.level = 1;
    attrs.accountLevel = 1;
    attrs.xp = 0;
    attrs.book_xp = 0;
    attrs.battlestars = 0;
    attrs.battlestars_season_total = 0;
    attrs.lifetime_wins = 0;

    if (Array.isArray(attrs.past_seasons)) {
        attrs.past_seasons = [];
    }
    if (typeof attrs.daily_rewards === "object" && attrs.daily_rewards !== null) {
        attrs.daily_rewards = {};
    }

    return true;
}

function sanitizeCommonCoreProfile(profile) {
    if (!profile || typeof profile !== "object") return false;
    if (!profile.items || typeof profile.items !== "object") profile.items = {};
    if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
    if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};

    for (const item of Object.values(profile.items)) {
        if (!item || typeof item !== "object") continue;
        const templateId = String(item.templateId || "").toLowerCase();
        if (templateId === "currency:mtxpurchased") {
            item.quantity = 0;
        }
    }

    const attrs = profile.stats.attributes;
    attrs.mtx_purchase_history = {};
    attrs.daily_purchases = {};
    attrs.weekly_purchases = {};
    attrs.monthly_purchases = {};
    attrs.in_app_purchases = {};

    return true;
}

function sanitizeProfile0Profile(profile) {
    if (!profile || typeof profile !== "object") return false;
    if (!profile.items || typeof profile.items !== "object") profile.items = {};
    if (!profile.stats || typeof profile.stats !== "object") profile.stats = {};
    if (!profile.stats.attributes || typeof profile.stats.attributes !== "object") profile.stats.attributes = {};

    for (const item of Object.values(profile.items)) {
        if (!item || typeof item !== "object") continue;
        const templateId = String(item.templateId || "").toLowerCase();
        if (templateId === "currency:mtxpurchased") {
            item.quantity = 0;
        }
    }

    const attrs = profile.stats.attributes;
    attrs.daily_purchases = {};
    attrs.weekly_purchases = {};
    attrs.monthly_purchases = {};
    attrs.in_app_purchases = {};

    return true;
}

function sanitizeProfileFile(filePath, fileName) {
    if (!shouldSanitizeProfiles()) return;
    const profile = readJSON(filePath);
    if (!profile) return;

    let changed = false;
    if (fileName === "athena.json") {
        changed = sanitizeAthenaProfile(profile);
    } else if (fileName === "common_core.json") {
        changed = sanitizeCommonCoreProfile(profile);
    } else if (fileName === "profile0.json") {
        changed = sanitizeProfile0Profile(profile);
    }

    if (changed) {
        writeJSON(filePath, profile);
    }
}

function sanitizeDirectoryProfiles(directory, files = listProfileFiles(directory)) {
    if (!shouldSanitizeProfiles()) return;
    for (const file of files) {
        sanitizeProfileFile(path.join(directory, file), file);
    }
}

function copyFiles(sourceDirectory, destinationDirectory, files) {
    ensureDirectory(destinationDirectory);
    for (const file of files) {
        const source = path.join(sourceDirectory, file);
        const destination = path.join(destinationDirectory, file);
        if (!fs.existsSync(source)) continue;
        fs.copyFileSync(source, destination);
    }
}

function clearProfileRequireCache(files) {
    for (const file of files) {
        const absolute = path.join(LIVE_PROFILE_DIR, file);
        if (!fs.existsSync(absolute)) continue;
        const resolved = require.resolve(absolute);
        delete require.cache[resolved];
    }
}

function ensureTemplate() {
    ensureDirectory(DB_ROOT);
    ensureDirectory(TEMPLATE_PROFILE_DIR);

    const liveFiles = listProfileFiles(LIVE_PROFILE_DIR);
    let templateFiles = listProfileFiles(TEMPLATE_PROFILE_DIR);

    // Create template on first run.
    if (templateFiles.length === 0) {
        copyFiles(LIVE_PROFILE_DIR, TEMPLATE_PROFILE_DIR, liveFiles);
        templateFiles = listProfileFiles(TEMPLATE_PROFILE_DIR);
        sanitizeDirectoryProfiles(TEMPLATE_PROFILE_DIR, templateFiles);
        return templateFiles;
    }

    // Keep template in sync when new profile JSON files are introduced by updates.
    const missing = liveFiles.filter((file) => !templateFiles.includes(file));
    if (missing.length > 0) {
        copyFiles(LIVE_PROFILE_DIR, TEMPLATE_PROFILE_DIR, missing);
    }
    templateFiles = listProfileFiles(TEMPLATE_PROFILE_DIR);
    sanitizeDirectoryProfiles(TEMPLATE_PROFILE_DIR, templateFiles);
    return templateFiles;
}

function ensureAccountProfileDirectory(accountId) {
    const files = ensureTemplate();
    ensureDirectory(ACCOUNT_PROFILE_ROOT);

    const safeAccountId = sanitizeAccountId(accountId);
    const accountDirectory = path.join(ACCOUNT_PROFILE_ROOT, safeAccountId);
    ensureDirectory(accountDirectory);

    const existingAccountFiles = listProfileFiles(accountDirectory);
    if (existingAccountFiles.length === 0) {
        copyFiles(TEMPLATE_PROFILE_DIR, accountDirectory, files);
    } else {
        const missing = files.filter((file) => !existingAccountFiles.includes(file));
        if (missing.length > 0) {
            copyFiles(TEMPLATE_PROFILE_DIR, accountDirectory, missing);
        }
    }

    sanitizeDirectoryProfiles(accountDirectory, files);

    return {
        accountDirectory,
        files
    };
}

async function acquireLock() {
    let release = null;
    const previous = queue;
    queue = new Promise((resolve) => {
        release = resolve;
    });
    await previous;
    return release;
}

async function activateAccountProfiles(accountId) {
    const releaseLock = await acquireLock();
    let released = false;

    try {
        const profileContext = ensureAccountProfileDirectory(accountId);
        copyFiles(profileContext.accountDirectory, LIVE_PROFILE_DIR, profileContext.files);
        clearProfileRequireCache(profileContext.files);

        return () => {
            if (released) return;
            released = true;

            try {
                copyFiles(LIVE_PROFILE_DIR, profileContext.accountDirectory, profileContext.files);
                clearProfileRequireCache(profileContext.files);
            } finally {
                releaseLock();
            }
        };
    } catch (err) {
        releaseLock();
        throw err;
    }
}

function resetAllAccountProfilesFromTemplate() {
    const files = ensureTemplate();
    sanitizeDirectoryProfiles(TEMPLATE_PROFILE_DIR, files);
    if (fs.existsSync(ACCOUNT_PROFILE_ROOT)) {
        fs.rmSync(ACCOUNT_PROFILE_ROOT, { recursive: true, force: true });
    }
    ensureDirectory(ACCOUNT_PROFILE_ROOT);
    copyFiles(TEMPLATE_PROFILE_DIR, LIVE_PROFILE_DIR, files);
    clearProfileRequireCache(files);
}

function seedAccountProfiles(accountIds = []) {
    for (const accountId of accountIds) {
        ensureAccountProfileDirectory(accountId);
    }
}

async function resetStwProfilesForAccount(accountId, options = {}) {
    const releaseLock = await acquireLock();
    const preserveFounders = options.preserveFounders !== false;
    const flushStorage = options.flushStorage !== false;

    try {
        const profileContext = ensureAccountProfileDirectory(accountId);
        const targetFiles = profileContext.files.filter((file) => STW_PROFILE_FILES.has(file));
        const founderSnapshots = {};

        if (preserveFounders) {
            for (const file of targetFiles) {
                const accountFilePath = path.join(profileContext.accountDirectory, file);
                const existing = readJSON(accountFilePath);
                founderSnapshots[file] = collectFounderPreservationSnapshot(existing);
            }
        }

        for (const file of targetFiles) {
            const templateFile = path.join(TEMPLATE_PROFILE_DIR, file);
            const accountFile = path.join(profileContext.accountDirectory, file);
            if (!fs.existsSync(templateFile)) continue;
            fs.copyFileSync(templateFile, accountFile);
            const resetProfile = readJSON(accountFile);
            const sanitized = sanitizeStwProfileForFreshStart(file, resetProfile, {
                flushStorage: flushStorage
            });
            const merged = preserveFounders
                ? mergeFounderSnapshot(sanitized, founderSnapshots[file])
                : sanitized;
            writeJSON(accountFile, merged);
        }

        return {
            ok: true,
            accountId: accountId,
            preserveFounders: preserveFounders,
            flushStorage: flushStorage,
            resetFiles: targetFiles
        };
    } finally {
        releaseLock();
    }
}

module.exports = {
    activateAccountProfiles,
    ensureAccountProfileDirectory,
    resetAllAccountProfilesFromTemplate,
    seedAccountProfiles,
    resetStwProfilesForAccount
};
