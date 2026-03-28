const Express = require("express");
const express = Express.Router();
const fs = require("fs");
const path = require("path");
const iniparser = require("ini");
const config = iniparser.parse(fs.readFileSync(path.join(__dirname, "..", "Config", "config.ini")).toString());
const functions = require("./functions.js");
const persistence = require("./persistence.js");
const resolver = require("./account-resolver.js");
const hostOrchestrator = require("./host-orchestrator.js");

function debugMatchmaking(event, payload = {}) {
    const enabled = (process.env.LAWIN_DEBUG_MATCHMAKING || "0").toString().trim().toLowerCase();
    if (enabled !== "1" && enabled !== "true" && enabled !== "yes" && enabled !== "on") return;
    try {
        console.log(`[lawin:matchmaking] ${event}`, JSON.stringify(payload));
    } catch (err) {
        console.log(`[lawin:matchmaking] ${event}`, payload);
    }
}

function ensureMatchmakingUp(res) {
    const serviceStatus = persistence.getServiceStatus();
    if (serviceStatus.matchmaking && serviceStatus.matchmaking.status === "DOWN") {
        res.status(503).json({
            errorCode: "errors.com.lawinserver.matchmaking.down",
            errorMessage: serviceStatus.matchmaking.message || "Matchmaking is currently disabled.",
            numericErrorCode: 11001,
            originatingService: "matchmaking",
            intent: "prod"
        });
        return false;
    }
    return true;
}

function detectMatchmakingMode(req) {
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const query = req.query || {};
    const explicitModeHint = ((req.cookies.currentGameModeHint || body.mode || query.mode || "").toString().trim().toUpperCase());
    if (explicitModeHint === "STW") return "STW";
    if (explicitModeHint === "BR") return "BR";

    const profileHint = (req.cookies.currentProfileId || query.profileId || body.profileId || "").toString().trim().toLowerCase();
    const stwProfiles = new Set(["campaign", "theater0", "outpost0", "collection_book_people0", "collection_book_schematics0"]);
    if (stwProfiles.has(profileHint)) {
        return "STW";
    }

    const signals = [
        query.bucketId,
        query.playlist,
        query.playlistName,
        query.profileId,
        query.partyPlayerIds,
        query.playerId,
        query.accountId,
        body.bucketId,
        body.playlist,
        body.playlistName,
        body.profileId,
        body.mode,
        req.cookies.currentProfileId,
        req.cookies.currentGameModeHint,
        req.cookies.currentMatchmakingMode
    ].map((value) => (value || "").toString().toLowerCase()).join(" ");

    const stwMarkers = [
        "campaign",
        "stw",
        "savetheworld",
        "twine",
        "stonewood",
        "plankerton",
        "canny",
        "pve",
        "theater"
    ];
    if (stwMarkers.some((marker) => signals.includes(marker))) {
        return "STW";
    }

    const accountIdentifier = resolveMatchmakingAccountIdentifier(req);
    if (accountIdentifier) {
        const active = findActiveStwSessionForAccount(accountIdentifier);
        if (active) return "STW";
    }

    const defaultMode = (process.env.LAWIN_DEFAULT_MATCHMAKING_MODE || "").toString().trim().toUpperCase();
    if (defaultMode === "STW") {
        return "STW";
    }

    return "BR";
}

function toList(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== "string") return [];
    return value.split(",").map((entry) => entry.trim()).filter(Boolean);
}

function getBody(req) {
    return (req && req.body && typeof req.body === "object") ? req.body : {};
}

function getQuery(req) {
    return (req && req.query && typeof req.query === "object") ? req.query : {};
}

function getParams(req) {
    return (req && req.params && typeof req.params === "object") ? req.params : {};
}

function normalizeAccountIdentifier(value) {
    if (!value || typeof value !== "string") return "";
    const cleaned = value.replace(/[\[\]'"`"]/g, "").trim();
    if (!cleaned) return "";
    if (cleaned.includes("@")) return cleaned.split("@")[0];
    return cleaned;
}

function extractWildcardCandidates(req) {
    const params = getParams(req);
    const wildcard = (params[0] || "").toString().trim();
    if (!wildcard) return [];

    const decoded = decodeURIComponent(wildcard);
    const candidates = [decoded];

    // Handle wildcard payloads containing ids in path/query-like strings.
    const tokens = decoded
        .split(/[\/,;:=?&]+/g)
        .map((token) => token.trim())
        .filter(Boolean);
    candidates.push(...tokens);

    return candidates;
}

function resolveMatchmakingAccountIdentifier(req) {
    const resolved = resolver.resolveAccountFromRequest(req, { allowAutoCreate: false });
    if (resolved && resolved.id) return resolved.id;

    const query = getQuery(req);
    const body = getBody(req);
    const params = getParams(req);
    const candidates = [
        params.accountId,
        params.account_id,
        params.playerId,
        query.playerId,
        query.accountId,
        query.account_id,
        body.playerId,
        body.accountId,
        body.account_id,
        query.partyMemberId,
        query.partyLeaderId,
        req.cookies.currentMatchmakingAccountId,
        req.headers["x-lawin-account"],
        ...extractWildcardCandidates(req)
    ];

    for (const candidate of candidates) {
        const normalized = normalizeAccountIdentifier(candidate);
        if (!normalized) continue;
        const account = persistence.findAccountByIdentifier(normalized);
        if (account) return account.id;
        if (!resolver.isRegisteredOnlyMode()) return normalized;
    }

    const partyPlayers = toList(query.partyPlayerIds || query.partyplayers || "");
    if (partyPlayers.length > 0) {
        const normalized = normalizeAccountIdentifier(partyPlayers[0]);
        if (normalized) {
            const account = persistence.findAccountByIdentifier(normalized);
            if (account) return account.id;
            if (!resolver.isRegisteredOnlyMode()) return normalized;
        }
    }

    const primaryIdentifier = (process.env.LAWIN_PRIMARY_ACCOUNT || "").trim();
    if (primaryIdentifier) {
        const primary = persistence.findAccountByIdentifier(primaryIdentifier);
        if (primary) return primary.id;
    }

    return "";
}

function resolveSessionSeed(req = {}) {
    const body = getBody(req);
    const query = getQuery(req);
    return {
        missionId: normalizeAccountIdentifier(body.missionId || query.missionId || "mission_autogen") || "mission_autogen",
        zoneName: normalizeAccountIdentifier(body.zoneName || query.zoneName || "Stonewood") || "Stonewood",
        difficulty: normalizeAccountIdentifier(body.difficulty || query.difficulty || "Normal") || "Normal",
        theaterId: normalizeAccountIdentifier(body.theaterId || query.theaterId || "theater_stonewood") || "theater_stonewood"
    };
}

function ensureStwSessionForAccount(accountIdentifier, req = {}) {
    if (!accountIdentifier) return null;

    let session = findActiveStwSessionForAccount(accountIdentifier);
    if (session) return session;

    const seed = resolveSessionSeed(req);
    session = persistence.queueStwMission(accountIdentifier, seed);
    persistence.joinStwMission(session.id, accountIdentifier);
    return persistence.getStwMissionSession(session.id) || session;
}

function extractSessionIdFromJoinRoute(req) {
    const direct = normalizeAccountIdentifier(req.params[0] || "");
    if (direct) return direct;
    const original = (req.originalUrl || "").toString();
    const match = original.match(/\/fortnite\/api\/(?:game\/v2\/)?(?:matchmakingservice|matchmaking)\/session\/([^\/?]+)\/join/i);
    if (match && match[1]) return normalizeAccountIdentifier(match[1]);
    return "";
}

function findActiveStwSessionForAccount(accountIdentifier) {
    if (!accountIdentifier) return null;
    const account = persistence.findAccountByIdentifier(accountIdentifier);
    if (!account) return null;
    const queued = persistence.listStwMissionSessions({ status: "QUEUED", limit: 300 });
    const started = persistence.listStwMissionSessions({ status: "IN_PROGRESS", limit: 300 });
    const sessions = [...queued, ...started];

    return sessions.find((session) => {
        if (!session || !Array.isArray(session.participants)) return false;
        return session.participants.some((participant) => participant.accountId === account.id);
    }) || null;
}

function findActiveHostSessionForStwSession(stwSessionId) {
    if (!stwSessionId) return null;
    const sessions = persistence.listHostSessions({ mode: "STW", limit: 500 });
    return sessions.find((session) => {
        if (!session || session.stwSessionId !== stwSessionId) return false;
        return isHostSessionUsable(session);
    }) || null;
}

function findAnyActiveStwHostSession() {
    const sessions = persistence.listHostSessions({ mode: "STW", limit: 500 });
    return sessions.find((session) => {
        if (!session) return false;
        return isHostSessionUsable(session);
    }) || null;
}

function isHostSessionUsable(session) {
    const status = (session.status || "").toUpperCase();
    if (status !== "STARTED" && status !== "QUEUED" && status !== "DRY_RUN") return false;

    if (status !== "STARTED") return true;

    const pid = Number(session.processId || 0);
    if (!Number.isFinite(pid) || pid <= 0) return true;

    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        persistence.updateHostSession(session.id, {
            status: "FAILED",
            notes: "Host process is no longer running."
        });
        return false;
    }
}

async function ensureStwProjectRebootBackend(session, accountIdentifier = "") {
    if (!session || !session.id) return null;

    let latestSession = session;
    if ((latestSession.status || "").toUpperCase() === "QUEUED") {
        const started = persistence.startStwMission(latestSession.id);
        if (started && started.ok && started.session) {
            latestSession = started.session;
        } else {
            latestSession = persistence.getStwMissionSession(latestSession.id) || latestSession;
        }
    }

    const orchestratorSettings = persistence.getHostOrchestratorSettings();
    if (!orchestratorSettings.enabled || orchestratorSettings.autoLaunchStw === false) {
        return null;
    }

    const existing = findActiveHostSessionForStwSession(latestSession.id);
    if (existing) return existing;

    const activeHost = findAnyActiveStwHostSession();
    if (activeHost) return activeHost;

    const fallbackHostAddress = (config.GameServer && config.GameServer.ip) ? config.GameServer.ip : "127.0.0.1";
    const fallbackHostPort = Number((config.GameServer && config.GameServer.port) || 7777);

    return hostOrchestrator.launchMatch({
        mode: "STW",
        accountId: accountIdentifier || "",
        ownerId: latestSession.ownerId || "",
        stwSessionId: latestSession.id,
        missionId: latestSession.missionId || "",
        playlistName: "Campaign_Default",
        hostAddress: fallbackHostAddress,
        hostPort: fallbackHostPort,
        source: "matchmaking",
        metadata: {
            zoneName: latestSession.zoneName || "",
            difficulty: latestSession.difficulty || "Normal"
        }
    });
}

function getSessionConfig(mode = "BR") {
    const normalized = mode === "STW" ? "STW" : "BR";
    const settings = normalized === "STW"
        ? persistence.getStwMatchmakingSettings()
        : persistence.getMatchmakingSettings();

    if (normalized === "STW") {
        const maxPublicPlayers = Math.max(1, Math.min(4, Number(settings.maxPlayers || 4)));
        const totalPlayers = 1;
        const openPublicPlayers = Math.max(0, maxPublicPlayers - totalPlayers);
        return {
            mode: "STW",
            bots: 0,
            maxPublicPlayers: maxPublicPlayers,
            totalPlayers: totalPlayers,
            openPublicPlayers: openPublicPlayers,
            region: settings.region || "NAE",
            subregion: settings.subregion || "NAE",
            playlistName: "Campaign_Default",
            gameMode: "FORTCAMPAIGN"
        };
    }

    const bots = Math.max(0, Number(settings.botsPerMatch || 0));
    const maxPublicPlayers = Math.max(1, Number(settings.maxPublicPlayers || 100));
    const totalPlayers = Math.max(1, Math.min(maxPublicPlayers, bots + 1));
    const openPublicPlayers = Math.max(0, maxPublicPlayers - totalPlayers);

    return {
        mode: "BR",
        bots: bots,
        maxPublicPlayers: maxPublicPlayers,
        totalPlayers: totalPlayers,
        openPublicPlayers: openPublicPlayers,
        region: settings.region || "NAE",
        subregion: settings.subregion || "NAE",
        playlistName: "Playlist_DefaultSolo",
        gameMode: "FORTATHENA"
    };
}

async function handleFindPlayer(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    const mode = detectMatchmakingMode(req);
    if (mode !== "STW") return res.json([]);

    let accountIdentifier = resolveMatchmakingAccountIdentifier(req);
    if (!accountIdentifier) {
        const primary = persistence.findPreferredPlayableAccount();
        if (primary) accountIdentifier = primary.id;
    }
    if (!accountIdentifier) return res.json([]);

    const session = ensureStwSessionForAccount(accountIdentifier, req);
    if (!session) return res.json([]);
    const hostSession = await ensureStwProjectRebootBackend(session, accountIdentifier);

    debugMatchmaking("findPlayer", {
        accountId: accountIdentifier,
        sessionId: session.id,
        hostSessionId: hostSession ? hostSession.id : "",
        hostStatus: hostSession ? hostSession.status : "",
        mode: mode,
        path: req.originalUrl
    });

    return res.json([{
        accountId: accountIdentifier,
        sessionId: session.id,
        status: session.status,
        mode: "STW"
    }]);
}

express.get("/fortnite/api/matchmaking/session/findPlayer/*", handleFindPlayer);
express.get("/fortnite/api/game/v2/matchmakingservice/findPlayer/*", handleFindPlayer);

async function handleTicket(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    const mode = detectMatchmakingMode(req);
    const accountIdentifier = resolveMatchmakingAccountIdentifier(req);
    const partyPlayerIds = toList(req.query.partyPlayerIds || req.query.partyplayers || "");

    debugMatchmaking("ticket", {
        mode: mode,
        accountId: accountIdentifier || "",
        partyCount: partyPlayerIds.length,
        path: req.originalUrl
    });

    res.cookie("currentbuildUniqueId", (req.query.bucketId || "0:unknown").split(":")[0]);
    res.cookie("currentMatchmakingMode", mode);
    res.cookie("currentGameModeHint", mode, { maxAge: 1000 * 60 * 15 });
    if (accountIdentifier) {
        res.cookie("currentMatchmakingAccountId", accountIdentifier, { maxAge: 1000 * 60 * 10 });
    }
    if (partyPlayerIds.length > 0) {
        res.cookie("currentMatchmakingPartyIds", partyPlayerIds.join(","), { maxAge: 1000 * 60 * 10 });
    }

    res.json({
        serviceUrl: mode === "STW" ? "ws://127.0.0.1/matchmaking/stw" : "ws://127.0.0.1/matchmaking",
        ticketType: mode === "STW" ? "mms-player-stw" : "mms-player",
        payload: "69=",
        signature: "420="
    });
    res.end();
}

express.get("/fortnite/api/game/v2/matchmakingservice/ticket/player/*", handleTicket);
express.get("/fortnite/api/matchmakingservice/ticket/player/*", handleTicket);

async function handleAccountSession(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    res.json({
        accountId: req.params.accountId,
        sessionId: req.params.sessionId,
        key: "AOJEv8uTFmUh7XM2328kq9rlAzeQ5xzWzPIiyKn2s7s="
    });
}

express.get("/fortnite/api/game/v2/matchmaking/account/:accountId/session/:sessionId", handleAccountSession);
express.get("/fortnite/api/game/v2/matchmakingservice/account/:accountId/session/:sessionId", handleAccountSession);

async function handleSessionById(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    const cookieMode = ((req.cookies.currentMatchmakingMode || "BR").toString().toUpperCase() === "STW") ? "STW" : "BR";
    const stwSessionById = persistence.getStwMissionSession(req.params.session_id);
    const mode = stwSessionById ? "STW" : cookieMode;
    let sessionConfig = getSessionConfig(mode);
    const stwSession = mode === "STW" ? stwSessionById : null;

    if (stwSession) {
        const participantCount = Array.isArray(stwSession.participants) ? stwSession.participants.length : 1;
        const maxPlayers = Math.max(1, Math.min(4, Number(stwSession.maxPlayers || 4)));
        sessionConfig = {
            mode: "STW",
            bots: 0,
            maxPublicPlayers: maxPlayers,
            totalPlayers: participantCount,
            openPublicPlayers: Math.max(0, maxPlayers - participantCount),
            region: stwSession.region || "NAE",
            subregion: stwSession.subregion || "NAE",
            playlistName: "Campaign_Default",
            gameMode: "FORTCAMPAIGN"
        };
    }

    res.json({
        id: req.params.session_id,
        ownerId: functions.MakeID().replace(/-/ig, "").toUpperCase(),
        ownerName: "[DS]fortnite-liveeugcec1c2e30ubrcore0a-z8hj-1968",
        serverName: "[DS]fortnite-liveeugcec1c2e30ubrcore0a-z8hj-1968",
        serverAddress: config.GameServer.ip,
        serverPort: Number(config.GameServer.port),
        maxPublicPlayers: sessionConfig.maxPublicPlayers,
        openPublicPlayers: sessionConfig.openPublicPlayers,
        maxPrivatePlayers: 0,
        openPrivatePlayers: 0,
        attributes: {
            REGION_s: sessionConfig.region,
            GAMEMODE_s: sessionConfig.gameMode,
            ALLOWBROADCASTING_b: true,
            SUBREGION_s: sessionConfig.subregion,
            DCID_s: "FORTNITE-LIVEEUGCEC1C2E30UBRCORE0A-14840880",
            tenant_s: "Fortnite",
            MATCHMAKINGPOOL_s: "Any",
            STORMSHIELDDEFENSETYPE_i: 0,
            HOTFIXVERSION_i: 0,
            PLAYLISTNAME_s: sessionConfig.playlistName,
            SESSIONKEY_s: functions.MakeID().replace(/-/ig, "").toUpperCase(),
            TENANT_s: "Fortnite",
            BEACONPORT_i: 15009,
            BOTS_i: sessionConfig.bots
        },
        publicPlayers: [],
        privatePlayers: [],
        totalPlayers: sessionConfig.totalPlayers,
        allowJoinInProgress: false,
        shouldAdvertise: false,
        isDedicated: false,
        usesStats: mode === "STW",
        allowInvites: false,
        usesPresence: false,
        allowJoinViaPresence: true,
        allowJoinViaPresenceFriendsOnly: false,
        buildUniqueId: req.cookies.currentbuildUniqueId || "0",
        lastUpdated: new Date().toISOString(),
        started: false
    });
}

express.get("/fortnite/api/matchmaking/session/:session_id", handleSessionById);
express.get("/fortnite/api/game/v2/matchmakingservice/session/:session_id", handleSessionById);

async function handleSessionJoin(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    const sessionId = extractSessionIdFromJoinRoute(req);
    const stwSession = sessionId ? persistence.getStwMissionSession(sessionId) : null;
    const cookieMode = ((req.cookies.currentMatchmakingMode || "BR").toString().toUpperCase() === "STW") ? "STW" : "BR";
    const mode = stwSession ? "STW" : cookieMode;
    if (mode === "STW" && sessionId) {
        const accountIdentifier = resolveMatchmakingAccountIdentifier(req);
        if (accountIdentifier) {
            persistence.joinStwMission(sessionId, accountIdentifier);
        }
    }
    res.status(204);
    res.end();
}

express.post("/fortnite/api/matchmaking/session/*/join", handleSessionJoin);
express.post("/fortnite/api/game/v2/matchmakingservice/session/*/join", handleSessionJoin);

async function handleMatchMakingRequest(req, res) {
    if (!ensureMatchmakingUp(res)) return;
    const mode = detectMatchmakingMode(req);
    if (mode !== "STW") return res.json([]);

    let accountIdentifier = resolveMatchmakingAccountIdentifier(req);
    if (!accountIdentifier) {
        const primary = persistence.findPreferredPlayableAccount();
        if (primary) accountIdentifier = primary.id;
    }
    if (!accountIdentifier) return res.json([]);

    res.cookie("currentMatchmakingMode", "STW");
    res.cookie("currentGameModeHint", "STW", { maxAge: 1000 * 60 * 15 });
    res.cookie("currentMatchmakingAccountId", accountIdentifier, { maxAge: 1000 * 60 * 10 });

    const session = ensureStwSessionForAccount(accountIdentifier, req);
    if (!session) return res.json([]);
    const hostSession = await ensureStwProjectRebootBackend(session, accountIdentifier);

    debugMatchmaking("matchMakingRequest", {
        accountId: accountIdentifier,
        sessionId: session.id,
        hostSessionId: hostSession ? hostSession.id : "",
        hostStatus: hostSession ? hostSession.status : "",
        status: session.status,
        mode: mode,
        path: req.originalUrl
    });

    res.json([{
        accountId: accountIdentifier,
        sessionId: session.id,
        mode: "STW",
        status: session.status
    }]);
}

express.post("/fortnite/api/matchmaking/session/matchMakingRequest", handleMatchMakingRequest);
express.post("/fortnite/api/game/v2/matchmakingservice/matchMakingRequest", handleMatchMakingRequest);

module.exports = express;
