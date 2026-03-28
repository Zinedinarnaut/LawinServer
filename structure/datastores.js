const { Pool } = require("pg");
const { createClient } = require("redis");

let postgresEnabled = false;
let redisEnabled = false;

let postgresPool = null;
let redisPublisher = null;
let redisSubscriber = null;

let initialized = false;
let initializePromise = null;

const writeQueues = new Map();
const subscriptionHandlers = new Map();
let normalizedMainQueue = Promise.resolve();
let normalizedAdminQueue = Promise.resolve();

const DEFAULT_PG_URL = "postgresql://lawin:change_me_for_real@127.0.0.1:5433/lawin";
const DEFAULT_REDIS_URL = "redis://127.0.0.1:6379";
const MAIN_STORE_KEY = "lawin_main_state";
const ADMIN_STORE_KEY = "lawin_admin_auth";

function buildPostgresConfig() {
    if (process.env.LAWIN_POSTGRES_URL) {
        return { connectionString: process.env.LAWIN_POSTGRES_URL };
    }

    if (process.env.DATABASE_URL) {
        return { connectionString: process.env.DATABASE_URL };
    }

    // Use the docker compose defaults unless disabled.
    return { connectionString: DEFAULT_PG_URL };
}

function shouldEnablePostgres() {
    const value = (process.env.LAWIN_POSTGRES_ENABLED || "1").toLowerCase();
    return value !== "0" && value !== "false" && value !== "off";
}

function shouldEnableRedis() {
    const value = (process.env.LAWIN_REDIS_ENABLED || "1").toLowerCase();
    return value !== "0" && value !== "false" && value !== "off";
}

async function ensurePostgresTables() {
    if (!postgresPool) return;
    await postgresPool.query(`
        CREATE TABLE IF NOT EXISTS lawin_json_store (
            store_key TEXT PRIMARY KEY,
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await postgresPool.query(`
        CREATE TABLE IF NOT EXISTS lawin_accounts (
            account_id TEXT PRIMARY KEY,
            username TEXT,
            display_name TEXT,
            email TEXT,
            created_at TIMESTAMPTZ,
            last_login TIMESTAMPTZ
        );

        CREATE TABLE IF NOT EXISTS lawin_friendships (
            account_id TEXT NOT NULL REFERENCES lawin_accounts(account_id) ON DELETE CASCADE,
            friend_account_id TEXT NOT NULL,
            created_at TIMESTAMPTZ,
            favorite BOOLEAN NOT NULL DEFAULT FALSE,
            PRIMARY KEY(account_id, friend_account_id)
        );

        CREATE TABLE IF NOT EXISTS lawin_player_progress (
            account_id TEXT PRIMARY KEY REFERENCES lawin_accounts(account_id) ON DELETE CASCADE,
            level INTEGER NOT NULL DEFAULT 1,
            xp BIGINT NOT NULL DEFAULT 0,
            vbucks BIGINT NOT NULL DEFAULT 0,
            battle_stars BIGINT NOT NULL DEFAULT 0,
            matches_played BIGINT NOT NULL DEFAULT 0,
            kills BIGINT NOT NULL DEFAULT 0,
            wins BIGINT NOT NULL DEFAULT 0,
            top10 BIGINT NOT NULL DEFAULT 0,
            battle_pass_purchased BOOLEAN NOT NULL DEFAULT FALSE,
            battle_pass_tier INTEGER NOT NULL DEFAULT 1,
            battle_pass_xp_boost INTEGER NOT NULL DEFAULT 0,
            battle_pass_friend_xp_boost INTEGER NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS lawin_inventory_items (
            account_id TEXT NOT NULL REFERENCES lawin_accounts(account_id) ON DELETE CASCADE,
            template_id TEXT NOT NULL,
            quantity BIGINT NOT NULL DEFAULT 0,
            PRIMARY KEY(account_id, template_id)
        );

        CREATE TABLE IF NOT EXISTS lawin_challenges (
            account_id TEXT NOT NULL REFERENCES lawin_accounts(account_id) ON DELETE CASCADE,
            challenge_date DATE NOT NULL,
            challenge_id TEXT NOT NULL,
            name TEXT,
            metric TEXT,
            target INTEGER NOT NULL DEFAULT 0,
            progress INTEGER NOT NULL DEFAULT 0,
            claimed BOOLEAN NOT NULL DEFAULT FALSE,
            reward_xp INTEGER NOT NULL DEFAULT 0,
            reward_vbucks INTEGER NOT NULL DEFAULT 0,
            reward_battle_stars INTEGER NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY(account_id, challenge_date, challenge_id)
        );

        CREATE TABLE IF NOT EXISTS lawin_parties (
            party_id TEXT PRIMARY KEY,
            owner_id TEXT,
            created_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ,
            meta JSONB NOT NULL DEFAULT '{}'::jsonb
        );

        CREATE TABLE IF NOT EXISTS lawin_party_members (
            party_id TEXT NOT NULL REFERENCES lawin_parties(party_id) ON DELETE CASCADE,
            account_id TEXT NOT NULL,
            display_name TEXT,
            role TEXT,
            joined_at TIMESTAMPTZ,
            PRIMARY KEY(party_id, account_id)
        );

        CREATE TABLE IF NOT EXISTS lawin_service_status (
            service_name TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            message TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS lawin_news_entries (
            channel TEXT NOT NULL,
            entry_id TEXT NOT NULL,
            title TEXT,
            body TEXT,
            image TEXT,
            adspace TEXT,
            tab_title_override TEXT,
            website_url TEXT,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ,
            PRIMARY KEY(channel, entry_id)
        );

        CREATE TABLE IF NOT EXISTS lawin_chat_messages (
            message_id TEXT PRIMARY KEY,
            sender TEXT,
            text TEXT,
            created_at TIMESTAMPTZ
        );

        CREATE TABLE IF NOT EXISTS lawin_map_config (
            id SMALLINT PRIMARY KEY DEFAULT 1,
            image_url TEXT,
            markers JSONB NOT NULL DEFAULT '[]'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS lawin_loot_spawns (
            spawn_id TEXT PRIMARY KEY,
            data JSONB NOT NULL
        );

        CREATE TABLE IF NOT EXISTS lawin_admin_users (
            admin_id TEXT PRIMARY KEY,
            username TEXT,
            created_at TIMESTAMPTZ,
            last_login TIMESTAMPTZ
        );

        CREATE TABLE IF NOT EXISTS lawin_admin_sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT,
            created_at TIMESTAMPTZ,
            last_seen_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ
        );
    `);
}

async function connectPostgres() {
    if (!shouldEnablePostgres()) return;
    const config = buildPostgresConfig();
    const pool = new Pool(config);
    await pool.query("SELECT 1");
    postgresPool = pool;
    postgresEnabled = true;
    await ensurePostgresTables();
    console.log("[lawin] PostgreSQL connected");
}

async function handleRedisMessage(channel, rawMessage) {
    if (!subscriptionHandlers.has(channel)) return;
    let payload = rawMessage;
    try {
        payload = JSON.parse(rawMessage);
    } catch (err) {
        // keep raw payload
    }
    const handlers = subscriptionHandlers.get(channel);
    for (const handler of handlers) {
        try {
            await handler(payload);
        } catch (err) {
            console.log(`[lawin] redis subscription handler error for ${channel}: ${err.message}`);
        }
    }
}

async function connectRedis() {
    if (!shouldEnableRedis()) return;
    const redisUrl = process.env.LAWIN_REDIS_URL || process.env.REDIS_URL || DEFAULT_REDIS_URL;
    const pub = createClient({ url: redisUrl });
    const sub = pub.duplicate();

    pub.on("error", (err) => {
        console.log(`[lawin] redis publisher error: ${err.message}`);
    });
    sub.on("error", (err) => {
        console.log(`[lawin] redis subscriber error: ${err.message}`);
    });

    await pub.connect();
    await sub.connect();

    redisPublisher = pub;
    redisSubscriber = sub;
    redisEnabled = true;

    sub.on("message", (channel, message) => {
        void handleRedisMessage(channel, message);
    });

    console.log("[lawin] Redis connected");
}

async function initializeDatastores() {
    if (initialized) return;
    if (initializePromise) return initializePromise;

    initializePromise = (async () => {
        try {
            await connectPostgres();
        } catch (err) {
            postgresEnabled = false;
            postgresPool = null;
            console.log(`[lawin] PostgreSQL unavailable, falling back to file persistence: ${err.message}`);
        }

        try {
            await connectRedis();
        } catch (err) {
            redisEnabled = false;
            redisPublisher = null;
            redisSubscriber = null;
            console.log(`[lawin] Redis unavailable, realtime falls back to local-only: ${err.message}`);
        }

        initialized = true;
    })();

    await initializePromise;
}

function isPostgresReady() {
    return postgresEnabled && !!postgresPool;
}

function isRedisReady() {
    return redisEnabled && !!redisPublisher && !!redisSubscriber;
}

async function loadJsonStore(storeKey) {
    if (!isPostgresReady()) return null;
    const result = await postgresPool.query(
        "SELECT payload FROM lawin_json_store WHERE store_key = $1",
        [storeKey]
    );
    if (result.rows.length === 0) return null;
    return result.rows[0].payload;
}

async function saveJsonStore(storeKey, payload) {
    if (!isPostgresReady()) return false;
    await postgresPool.query(
        `
        INSERT INTO lawin_json_store (store_key, payload, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (store_key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
        `,
        [storeKey, JSON.stringify(payload)]
    );
    return true;
}

function queueJsonStoreSave(storeKey, payload) {
    if (!isPostgresReady()) return;

    const previous = writeQueues.get(storeKey) || Promise.resolve();
    const next = previous
        .catch(() => {})
        .then(() => saveJsonStore(storeKey, payload))
        .catch((err) => {
            console.log(`[lawin] failed to persist ${storeKey} to postgres: ${err.message}`);
        });

    writeQueues.set(storeKey, next);

    if (storeKey === MAIN_STORE_KEY) {
        queueNormalizedMainSync(payload);
    }
    if (storeKey === ADMIN_STORE_KEY) {
        queueNormalizedAdminSync(payload);
    }
}

function queueNormalizedMainSync(mainState) {
    if (!isPostgresReady()) return;
    normalizedMainQueue = normalizedMainQueue
        .catch(() => {})
        .then(() => syncNormalizedMain(mainState))
        .catch((err) => {
            console.log(`[lawin] normalized main sync failed: ${err.message}`);
        });
}

function queueNormalizedAdminSync(adminState) {
    if (!isPostgresReady()) return;
    normalizedAdminQueue = normalizedAdminQueue
        .catch(() => {})
        .then(() => syncNormalizedAdmin(adminState))
        .catch((err) => {
            console.log(`[lawin] normalized admin sync failed: ${err.message}`);
        });
}

function toTimestamp(value) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString();
}

function challengeDateOf(account) {
    const date = account && account.playerData && account.playerData.challenges && account.playerData.challenges.date;
    if (!date) return new Date().toISOString().slice(0, 10);
    return date;
}

async function syncNormalizedMain(mainState) {
    if (!isPostgresReady()) return;
    if (!mainState || typeof mainState !== "object") return;

    const client = await postgresPool.connect();
    try {
        await client.query("BEGIN");
        await client.query(`
            TRUNCATE TABLE
                lawin_friendships,
                lawin_inventory_items,
                lawin_challenges,
                lawin_player_progress,
                lawin_party_members,
                lawin_parties,
                lawin_news_entries,
                lawin_service_status,
                lawin_chat_messages,
                lawin_loot_spawns,
                lawin_map_config,
                lawin_accounts
            RESTART IDENTITY CASCADE
        `);

        const accounts = Object.values(mainState.accounts || {});
        for (const account of accounts) {
            await client.query(
                `
                INSERT INTO lawin_accounts (account_id, username, display_name, email, created_at, last_login)
                VALUES ($1, $2, $3, $4, $5, $6)
                `,
                [
                    account.id,
                    account.username || "",
                    account.displayName || "",
                    account.email || "",
                    toTimestamp(account.createdAt),
                    toTimestamp(account.lastLogin)
                ]
            );

            const playerData = account.playerData || {};
            const stats = playerData.stats || {};
            const battlePass = playerData.battlePass || {};
            await client.query(
                `
                INSERT INTO lawin_player_progress (
                    account_id, level, xp, vbucks, battle_stars,
                    matches_played, kills, wins, top10,
                    battle_pass_purchased, battle_pass_tier, battle_pass_xp_boost, battle_pass_friend_xp_boost, updated_at
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
                `,
                [
                    account.id,
                    Number(playerData.level || 1),
                    Number(playerData.xp || 0),
                    Number(playerData.vbucks || 0),
                    Number(playerData.battleStars || 0),
                    Number(stats.matchesPlayed || 0),
                    Number(stats.kills || 0),
                    Number(stats.wins || 0),
                    Number(stats.top10 || 0),
                    Boolean(battlePass.purchased || false),
                    Number(battlePass.tier || 1),
                    Number(battlePass.xpBoost || 0),
                    Number(battlePass.friendXpBoost || 0)
                ]
            );

            for (const friend of account.friends || []) {
                await client.query(
                    `
                    INSERT INTO lawin_friendships (account_id, friend_account_id, created_at, favorite)
                    VALUES ($1, $2, $3, $4)
                    `,
                    [
                        account.id,
                        friend.accountId || "",
                        toTimestamp(friend.created),
                        Boolean(friend.favorite || false)
                    ]
                );
            }

            for (const item of playerData.inventory || []) {
                await client.query(
                    `
                    INSERT INTO lawin_inventory_items (account_id, template_id, quantity)
                    VALUES ($1, $2, $3)
                    `,
                    [
                        account.id,
                        item.templateId || "",
                        Number(item.quantity || 0)
                    ]
                );
            }

            const challenges = playerData.challenges || {};
            const challengeDate = challengeDateOf(account);
            for (const entry of challenges.entries || []) {
                const rewards = entry.rewards || {};
                await client.query(
                    `
                    INSERT INTO lawin_challenges (
                        account_id, challenge_date, challenge_id, name, metric, target, progress, claimed,
                        reward_xp, reward_vbucks, reward_battle_stars, updated_at
                    )
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
                    `,
                    [
                        account.id,
                        challengeDate,
                        entry.id || "",
                        entry.name || "",
                        entry.metric || "",
                        Number(entry.target || 0),
                        Number(entry.progress || 0),
                        Boolean(entry.claimed || false),
                        Number(rewards.xp || 0),
                        Number(rewards.vbucks || 0),
                        Number(rewards.battleStars || 0)
                    ]
                );
            }
        }

        const parties = Object.values(mainState.parties || {});
        for (const party of parties) {
            await client.query(
                `
                INSERT INTO lawin_parties (party_id, owner_id, created_at, updated_at, meta)
                VALUES ($1, $2, $3, $4, $5::jsonb)
                `,
                [
                    party.id,
                    party.ownerId || "",
                    toTimestamp(party.createdAt),
                    toTimestamp(party.updatedAt),
                    JSON.stringify(party.meta || {})
                ]
            );

            for (const member of party.members || []) {
                await client.query(
                    `
                    INSERT INTO lawin_party_members (party_id, account_id, display_name, role, joined_at)
                    VALUES ($1, $2, $3, $4, $5)
                    `,
                    [
                        party.id,
                        member.accountId || "",
                        member.displayName || "",
                        member.role || "",
                        toTimestamp(member.joinedAt)
                    ]
                );
            }
        }

        const statuses = mainState.serviceStatus || {};
        for (const [serviceName, value] of Object.entries(statuses)) {
            await client.query(
                `
                INSERT INTO lawin_service_status (service_name, status, message, updated_at)
                VALUES ($1, $2, $3, NOW())
                `,
                [
                    serviceName,
                    value && value.status ? value.status : "UP",
                    value && value.message ? value.message : ""
                ]
            );
        }

        const news = mainState.news || {};
        for (const channel of ["motd", "battleroyalenews", "savetheworldnews"]) {
            for (const entry of news[channel] || []) {
                await client.query(
                    `
                    INSERT INTO lawin_news_entries (
                        channel, entry_id, title, body, image, adspace, tab_title_override, website_url, enabled, created_at
                    )
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                    `,
                    [
                        channel,
                        entry.id || "",
                        entry.title || "",
                        entry.body || "",
                        entry.image || "",
                        entry.adspace || "",
                        entry.tabTitleOverride || "",
                        entry.websiteURL || "",
                        entry.enabled !== false,
                        toTimestamp(entry.createdAt)
                    ]
                );
            }
        }

        for (const message of (mainState.chat && mainState.chat.global) || []) {
            await client.query(
                `
                INSERT INTO lawin_chat_messages (message_id, sender, text, created_at)
                VALUES ($1, $2, $3, $4)
                `,
                [
                    message.id || "",
                    message.from || "",
                    message.text || "",
                    toTimestamp(message.createdAt)
                ]
            );
        }

        const settings = mainState.settings || {};
        const map = settings.map || {};
        await client.query(
            `
            INSERT INTO lawin_map_config (id, image_url, markers, updated_at)
            VALUES (1, $1, $2::jsonb, NOW())
            `,
            [map.imageUrl || "", JSON.stringify(map.markers || [])]
        );

        for (let index = 0; index < (settings.lootSpawns || []).length; index++) {
            const spawn = settings.lootSpawns[index] || {};
            const spawnId = spawn.id || `spawn_${index}`;
            await client.query(
                `
                INSERT INTO lawin_loot_spawns (spawn_id, data)
                VALUES ($1, $2::jsonb)
                `,
                [spawnId, JSON.stringify(spawn)]
            );
        }

        await client.query("COMMIT");
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}

async function syncNormalizedAdmin(adminState) {
    if (!isPostgresReady()) return;
    if (!adminState || typeof adminState !== "object") return;
    const client = await postgresPool.connect();
    try {
        await client.query("BEGIN");
        await client.query("TRUNCATE TABLE lawin_admin_sessions, lawin_admin_users");

        const users = Object.values(adminState.users || {});
        for (const user of users) {
            await client.query(
                `
                INSERT INTO lawin_admin_users (admin_id, username, created_at, last_login)
                VALUES ($1, $2, $3, $4)
                `,
                [
                    user.id || "",
                    user.username || "",
                    toTimestamp(user.createdAt),
                    toTimestamp(user.lastLogin)
                ]
            );
        }

        const sessions = Object.entries(adminState.sessions || {});
        for (const [token, session] of sessions) {
            await client.query(
                `
                INSERT INTO lawin_admin_sessions (token, user_id, created_at, last_seen_at, expires_at)
                VALUES ($1, $2, $3, $4, $5)
                `,
                [
                    token,
                    session.userId || "",
                    toTimestamp(session.createdAt),
                    toTimestamp(session.lastSeenAt),
                    toTimestamp(session.expiresAt)
                ]
            );
        }

        await client.query("COMMIT");
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}

async function publish(channel, payload) {
    if (!isRedisReady()) return false;
    const encoded = typeof payload === "string" ? payload : JSON.stringify(payload);
    await redisPublisher.publish(channel, encoded);
    return true;
}

async function subscribe(channel, handler) {
    if (!isRedisReady()) return false;

    if (!subscriptionHandlers.has(channel)) {
        subscriptionHandlers.set(channel, new Set());
        await redisSubscriber.subscribe(channel);
    }
    subscriptionHandlers.get(channel).add(handler);
    return true;
}

async function closeDatastores() {
    if (redisSubscriber) {
        try {
            await redisSubscriber.quit();
        } catch (err) {}
    }
    if (redisPublisher) {
        try {
            await redisPublisher.quit();
        } catch (err) {}
    }
    if (postgresPool) {
        try {
            await postgresPool.end();
        } catch (err) {}
    }
}

module.exports = {
    initializeDatastores,
    closeDatastores,
    isPostgresReady,
    isRedisReady,
    loadJsonStore,
    saveJsonStore,
    queueJsonStoreSave,
    publish,
    subscribe
};
