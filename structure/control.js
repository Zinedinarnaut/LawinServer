const Express = require("express");
const express = Express.Router();
const persistence = require("./persistence.js");
const resolver = require("./account-resolver.js");
const adminAuth = require("./admin-auth.js");
const profileStore = require("./profile-store.js");
const hostOrchestrator = require("./host-orchestrator.js");

const ADMIN_BOOTSTRAP_KEY = process.env.LAWIN_ADMIN_KEY || "";

function extractAdminToken(req) {
    if (typeof req.headers["x-admin-token"] === "string") return req.headers["x-admin-token"];
    const auth = req.headers.authorization || "";
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
        return auth.slice(7).trim();
    }
    if (typeof req.body.adminToken === "string") return req.body.adminToken;
    return "";
}

function requireAdmin(req, res, next) {
    const adminToken = extractAdminToken(req);
    if (adminToken) {
        const adminUser = adminAuth.getAdminUserByToken(adminToken);
        if (adminUser) {
            req.adminUser = adminUser;
            return next();
        }
    }

    if (ADMIN_BOOTSTRAP_KEY && req.headers["x-admin-key"] === ADMIN_BOOTSTRAP_KEY) {
        req.adminUser = {
            id: "bootstrap",
            username: "bootstrap"
        };
        return next();
    }

    return res.status(401).json({
        error: "Admin authentication required."
    });
}

function authOrAccount(req, res, autoCreate = true) {
    const account = resolver.resolveAccountFromRequest(req, { allowAutoCreate: autoCreate });
    if (!account) {
        res.status(401).json({
            error: "Could not resolve account. Login first or provide accountId."
        });
        return null;
    }
    return account;
}

function isAdminRequest(req) {
    const adminToken = extractAdminToken(req);
    if (adminToken && adminAuth.getAdminUserByToken(adminToken)) return true;
    if (ADMIN_BOOTSTRAP_KEY && req.headers["x-admin-key"] === ADMIN_BOOTSTRAP_KEY) return true;
    return false;
}

express.get("/lawin/api", async (req, res) => {
    res.json({
        name: "Lawin Control API",
        version: 1,
        database: "database/lawin-db.json",
        adminUsersConfigured: adminAuth.hasAdminUsers(),
        adminBootstrapKeyConfigured: !!ADMIN_BOOTSTRAP_KEY
    });
});

express.post("/lawin/api/admin/auth/register", async (req, res) => {
    const hasUsers = adminAuth.hasAdminUsers();
    if (hasUsers) {
        let allowed = false;
        const adminToken = extractAdminToken(req);
        if (adminToken && adminAuth.getAdminUserByToken(adminToken)) allowed = true;
        if (ADMIN_BOOTSTRAP_KEY && req.headers["x-admin-key"] === ADMIN_BOOTSTRAP_KEY) allowed = true;
        if (!allowed) {
            return res.status(401).json({
                error: "Only authenticated admins can create additional admin users."
            });
        }
    } else if (ADMIN_BOOTSTRAP_KEY) {
        const provided = req.body.bootstrapKey || req.headers["x-admin-key"] || "";
        if (provided !== ADMIN_BOOTSTRAP_KEY) {
            return res.status(401).json({
                error: "Invalid bootstrap key."
            });
        }
    }

    const result = adminAuth.registerAdmin(req.body.username, req.body.password);
    if (!result.ok) return res.status(400).json(result);

    const adminUser = adminAuth.authenticateAdmin(req.body.username, req.body.password);
    const token = adminAuth.createAdminSession(adminUser.id, {
        userAgent: req.headers["user-agent"] || ""
    });

    return res.json({
        ok: true,
        admin: adminAuth.sanitizeUser(adminUser),
        admin_token: token,
        token_type: "admin_bearer",
        expires_in: 43200
    });
});

express.post("/lawin/api/admin/auth/login", async (req, res) => {
    const adminUser = adminAuth.authenticateAdmin(req.body.username, req.body.password);
    if (!adminUser) {
        return res.status(401).json({
            ok: false,
            error: "Invalid admin credentials."
        });
    }
    const token = adminAuth.createAdminSession(adminUser.id, {
        userAgent: req.headers["user-agent"] || ""
    });
    return res.json({
        ok: true,
        admin: adminAuth.sanitizeUser(adminUser),
        admin_token: token,
        token_type: "admin_bearer",
        expires_in: 43200
    });
});

express.get("/lawin/api/admin/auth/me", requireAdmin, async (req, res) => {
    const token = extractAdminToken(req);
    if (token) {
        const adminUser = adminAuth.getAdminUserByToken(token);
        if (adminUser) {
            return res.json({
                admin: adminAuth.sanitizeUser(adminUser)
            });
        }
    }
    return res.json({
        admin: req.adminUser
    });
});

express.post("/lawin/api/admin/auth/logout", requireAdmin, async (req, res) => {
    const token = extractAdminToken(req);
    if (token) adminAuth.revokeAdminSession(token);
    return res.json({ ok: true });
});

express.post("/lawin/api/accounts/register", async (req, res) => {
    const result = persistence.registerAccount({
        username: req.body.username,
        password: req.body.password || "",
        displayName: req.body.displayName || req.body.username,
        email: req.body.email || ""
    });

    if (!result.ok) {
        return res.status(400).json(result);
    }

    const token = persistence.createSession(result.account.id, {
        clientId: "lawin-custom-register"
    });

    res.json({
        ok: true,
        account: persistence.sanitizeAccount(result.account),
        access_token: token,
        token_type: "bearer",
        expires_in: 28800
    });
});

express.post("/lawin/api/accounts/login", async (req, res) => {
    const identifier = req.body.username || req.body.email || req.body.accountId;
    const password = req.body.password || "";
    const autoCreate = req.body.allowAutoCreate === true;
    let account = persistence.authenticateAccount(identifier, password);

    if (!account && autoCreate && identifier) {
        account = persistence.ensureAccount(identifier);
    }

    if (!account) {
        return res.status(401).json({
            ok: false,
            error: "Invalid credentials."
        });
    }

    const token = persistence.createSession(account.id, {
        clientId: "lawin-custom-login"
    });

    res.json({
        ok: true,
        account: persistence.sanitizeAccount(account),
        access_token: token,
        token_type: "bearer",
        expires_in: 28800
    });
});

express.get("/lawin/api/accounts/me", async (req, res) => {
    const token = resolver.extractBearerToken(req);
    if (!token) {
        return res.status(401).json({
            error: "Missing bearer token."
        });
    }
    const account = persistence.getAccountByToken(token);
    if (!account) {
        return res.status(401).json({
            error: "Invalid or expired token."
        });
    }
    res.json({
        account: persistence.sanitizeAccount(account),
        player: persistence.getPlayerSnapshot(account.id).playerData
    });
});

express.get("/lawin/api/accounts", requireAdmin, async (req, res) => {
    res.json({
        accounts: persistence.listAccounts()
    });
});

express.get("/lawin/api/player/:accountId", async (req, res) => {
    const snapshot = persistence.getPlayerSnapshot(req.params.accountId);
    if (!snapshot) {
        return res.status(404).json({ error: "Account not found." });
    }
    res.json(snapshot);
});

express.get("/lawin/api/challenges/:accountId", async (req, res) => {
    const snapshot = persistence.getPlayerSnapshot(req.params.accountId);
    if (!snapshot) {
        return res.status(404).json({ error: "Account not found." });
    }
    res.json({
        account: snapshot.account,
        challenges: snapshot.playerData.challenges,
        stats: snapshot.playerData.stats
    });
});

express.post("/lawin/api/challenges/:accountId/track", async (req, res) => {
    const tracked = persistence.trackChallenges(req.params.accountId, {
        kills: req.body.kills || 0,
        placement: req.body.placement || 0,
        matchPlayed: req.body.matchPlayed !== false,
        won: req.body.won === true
    });

    if (!tracked) {
        return res.status(404).json({ error: "Account not found." });
    }

    res.json({
        ok: true,
        tracked: tracked
    });
});

express.post("/lawin/api/challenges/:accountId/claim/:challengeId", async (req, res) => {
    const result = persistence.claimChallenge(req.params.accountId, req.params.challengeId);
    if (!result.ok) {
        return res.status(400).json(result);
    }
    res.json(result);
});

express.post("/lawin/api/rewards/:accountId/grant", requireAdmin, async (req, res) => {
    const result = persistence.grantRewards(req.params.accountId, {
        xp: req.body.xp || 0,
        vbucks: req.body.vbucks || 0,
        battleStars: req.body.battleStars || 0,
        itemTemplateId: req.body.itemTemplateId || "",
        itemQuantity: req.body.itemQuantity || 1
    });
    if (!result.ok) {
        return res.status(404).json(result);
    }
    res.json(result);
});

express.get("/lawin/api/services/status", async (req, res) => {
    res.json({
        services: persistence.getServiceStatus()
    });
});

express.put("/lawin/api/services/status", requireAdmin, async (req, res) => {
    const services = persistence.updateServiceStatus(req.body || {});
    res.json({
        ok: true,
        services: services
    });
});

express.get("/lawin/api/matchmaking/settings", async (req, res) => {
    res.json({
        matchmaking: persistence.getMatchmakingSettings()
    });
});

express.put("/lawin/api/matchmaking/settings", requireAdmin, async (req, res) => {
    const settings = persistence.updateMatchmakingSettings(req.body || {});
    res.json({
        ok: true,
        matchmaking: settings
    });
});

express.get("/lawin/api/stw/:accountId/progression", async (req, res) => {
    const snapshot = persistence.getStwProgress(req.params.accountId);
    if (!snapshot) {
        return res.status(404).json({ error: "Account not found." });
    }
    res.json(snapshot);
});

express.post("/lawin/api/stw/:accountId/reset", requireAdmin, async (req, res) => {
    const preserveFounders = req.body.preserveFounders !== false;
    const clearSessions = req.body.clearSessions !== false;
    const resetProfiles = req.body.resetProfiles !== false;
    const flushStorage = req.body.flushStorage !== false;

    const result = persistence.resetStwProgress(req.params.accountId, {
        clearSessions: clearSessions
    });
    if (!result.ok) return res.status(404).json(result);

    let profileReset = null;
    if (resetProfiles) {
        profileReset = await profileStore.resetStwProfilesForAccount(req.params.accountId, {
            preserveFounders: preserveFounders,
            flushStorage: flushStorage
        });
    }

    res.json({
        ...result,
        profileReset: profileReset
    });
});

express.get("/lawin/api/stw/matchmaking/settings", async (req, res) => {
    res.json({
        matchmaking: persistence.getStwMatchmakingSettings()
    });
});

express.put("/lawin/api/stw/matchmaking/settings", requireAdmin, async (req, res) => {
    const settings = persistence.updateStwMatchmakingSettings(req.body || {});
    res.json({
        ok: true,
        matchmaking: settings
    });
});

express.get("/lawin/api/stw/economy", async (req, res) => {
    res.json({
        economy: persistence.getStwEconomySettings()
    });
});

express.put("/lawin/api/stw/economy", requireAdmin, async (req, res) => {
    const economy = persistence.updateStwEconomySettings(req.body || {});
    res.json({
        ok: true,
        economy: economy
    });
});

express.get("/lawin/api/host/settings", requireAdmin, async (req, res) => {
    res.json({
        settings: persistence.getHostOrchestratorSettings()
    });
});

express.put("/lawin/api/host/settings", requireAdmin, async (req, res) => {
    const settings = persistence.updateHostOrchestratorSettings(req.body || {});
    res.json({
        ok: true,
        settings: settings
    });
});

express.get("/lawin/api/host/sessions", requireAdmin, async (req, res) => {
    const sessions = persistence.listHostSessions({
        mode: req.query.mode || "",
        status: req.query.status || "",
        limit: req.query.limit || 100
    });
    res.json({
        sessions: sessions
    });
});

express.post("/lawin/api/host/launch", requireAdmin, async (req, res) => {
    const hostSession = await hostOrchestrator.launchMatch({
        mode: req.body.mode || "STW",
        accountId: req.body.accountId || "",
        ownerId: req.body.ownerId || "",
        stwSessionId: req.body.stwSessionId || "",
        missionId: req.body.missionId || "",
        playlistName: req.body.playlistName || "",
        source: "manual",
        metadata: req.body.metadata || {}
    });
    res.json({
        ok: true,
        hostSession: hostSession
    });
});

express.post("/lawin/api/host/sessions/:sessionId/stop", requireAdmin, async (req, res) => {
    const result = hostOrchestrator.stopMatch(req.params.sessionId);
    if (!result.ok) return res.status(404).json(result);
    res.json(result);
});

express.get("/lawin/api/stw/missions", async (req, res) => {
    const sessions = persistence.listStwMissionSessions({
        status: req.query.status || "",
        ownerId: req.query.ownerId || "",
        limit: req.query.limit || 100
    });
    res.json({
        sessions: sessions
    });
});

express.post("/lawin/api/stw/missions/queue", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const session = persistence.queueStwMission(account.id, req.body || {});
    res.json({
        ok: true,
        session: session
    });
});

express.get("/lawin/api/stw/missions/:sessionId", async (req, res) => {
    const session = persistence.getStwMissionSession(req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "Session not found." });
    }
    res.json({ session: session });
});

express.post("/lawin/api/stw/missions/:sessionId/join", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const result = persistence.joinStwMission(req.params.sessionId, account.id);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.post("/lawin/api/stw/missions/:sessionId/start", async (req, res) => {
    const session = persistence.getStwMissionSession(req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "Session not found." });
    }

    const adminOverride = isAdminRequest(req);
    let account = null;
    if (!adminOverride) {
        account = authOrAccount(req, res);
        if (!account) return;
        if (account.id !== session.ownerId) {
            return res.status(403).json({
                error: "Only session owner or admin can start this mission."
            });
        }
    }

    const result = persistence.startStwMission(req.params.sessionId);
    if (!result.ok) return res.status(400).json(result);

    let hostSession = null;
    const hostSettings = persistence.getHostOrchestratorSettings();
    if (hostSettings.enabled && hostSettings.autoLaunchStw !== false) {
        const existing = persistence.listHostSessions({ mode: "STW", limit: 500 }).find((candidate) => {
            if (!candidate || candidate.stwSessionId !== req.params.sessionId) return false;
            const status = (candidate.status || "").toUpperCase();
            return status === "QUEUED" || status === "STARTED" || status === "DRY_RUN";
        });

        if (existing) {
            hostSession = existing;
        } else {
            hostSession = await hostOrchestrator.launchMatch({
                mode: "STW",
                accountId: account ? account.id : "",
                ownerId: session.ownerId || "",
                stwSessionId: req.params.sessionId,
                missionId: session.missionId || "",
                playlistName: "Campaign_Default",
                hostAddress: (req.body && req.body.hostAddress) || "",
                hostPort: Number((req.body && req.body.hostPort) || 0),
                source: "stw_api_start",
                metadata: {
                    zoneName: session.zoneName || "",
                    difficulty: session.difficulty || "Normal"
                }
            });
        }
    }

    res.json({
        ...result,
        hostSession: hostSession
    });
});

express.post("/lawin/api/stw/missions/:sessionId/complete", async (req, res) => {
    const session = persistence.getStwMissionSession(req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "Session not found." });
    }

    const adminOverride = isAdminRequest(req);
    let account = null;
    if (!adminOverride) {
        account = authOrAccount(req, res);
        if (!account) return;
        if (account.id !== session.ownerId) {
            return res.status(403).json({
                error: "Only session owner or admin can complete this mission."
            });
        }
    }

    const result = persistence.completeStwMission(req.params.sessionId, req.body || {});
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.get("/lawin/api/news", async (req, res) => {
    res.json({
        news: persistence.getNews()
    });
});

express.put("/lawin/api/news/login-message", requireAdmin, async (req, res) => {
    const message = req.body.message || null;
    persistence.setLoginMessage(message);
    res.json({
        ok: true,
        loginMessage: message
    });
});

express.post("/lawin/api/news/seed-defaults", requireAdmin, async (req, res) => {
    const news = persistence.seedDefaultNews(req.body || {});
    res.json({
        ok: true,
        news: news
    });
});

express.post("/lawin/api/news/:channel", requireAdmin, async (req, res) => {
    const channel = req.params.channel;
    const allowed = new Set(["motd", "battleroyalenews", "savetheworldnews"]);
    if (!allowed.has(channel)) {
        return res.status(400).json({
            error: "Invalid channel."
        });
    }
    const entry = persistence.upsertNewsEntry(channel, req.body || {});
    if (!entry) {
        return res.status(400).json({
            error: "Could not save news entry."
        });
    }
    res.json({
        ok: true,
        entry: entry
    });
});

express.delete("/lawin/api/news/:channel/:id", requireAdmin, async (req, res) => {
    const ok = persistence.removeNewsEntry(req.params.channel, req.params.id);
    res.json({ ok });
});

express.get("/lawin/api/chat/global", async (req, res) => {
    const limit = Number(req.query.limit || 50);
    res.json({
        messages: persistence.getGlobalChatMessages(limit)
    });
});

express.post("/lawin/api/chat/global", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const entry = persistence.addGlobalChatMessage({
        from: account.displayName,
        text: req.body.text
    });
    if (!entry) {
        return res.status(400).json({
            error: "Message text is required."
        });
    }
    res.json({
        ok: true,
        message: entry
    });
});

express.get("/lawin/api/friends/:accountId", async (req, res) => {
    res.json({
        friends: persistence.getFriends(req.params.accountId)
    });
});

express.post("/lawin/api/friends/:accountId/add", async (req, res) => {
    const target = req.body.targetAccountId || req.body.targetUsername;
    const result = persistence.addFriend(req.params.accountId, target);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.post("/lawin/api/friends/:accountId/remove", async (req, res) => {
    const target = req.body.targetAccountId || req.body.targetUsername;
    const result = persistence.removeFriend(req.params.accountId, target);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.post("/lawin/api/party/create", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const party = persistence.createParty(account.id, req.body.meta || {});
    res.json({
        ok: true,
        party: party
    });
});

express.get("/lawin/api/party/:partyId", async (req, res) => {
    const party = persistence.getParty(req.params.partyId);
    if (!party) {
        return res.status(404).json({ error: "Party not found." });
    }
    res.json({ party: party });
});

express.post("/lawin/api/party/:partyId/join", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const result = persistence.joinParty(req.params.partyId, account.id);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.post("/lawin/api/party/:partyId/leave", async (req, res) => {
    const account = authOrAccount(req, res);
    if (!account) return;
    const result = persistence.leaveParty(req.params.partyId, account.id);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
});

express.get("/lawin/api/map", async (req, res) => {
    res.json({
        map: persistence.getMapConfig(),
        lootSpawns: persistence.getLootSpawns()
    });
});

express.put("/lawin/api/map", requireAdmin, async (req, res) => {
    const map = persistence.updateMapConfig(req.body || {});
    res.json({
        ok: true,
        map: map
    });
});

express.put("/lawin/api/loot-spawns", requireAdmin, async (req, res) => {
    const lootSpawns = persistence.updateLootSpawns(req.body.lootSpawns || req.body || []);
    res.json({
        ok: true,
        lootSpawns: lootSpawns
    });
});

express.post("/lawin/api/admin/migrate-legacy-accounts", requireAdmin, async (req, res) => {
    const result = persistence.migrateLegacyAccounts({
        resetProgress: req.body.resetProgress !== false
    });

    const accountIds = persistence.listAccounts().map((account) => account.id);
    profileStore.seedAccountProfiles(accountIds);

    res.json({
        ok: true,
        result: {
            ...result,
            profileStoresSeeded: accountIds.length
        }
    });
});

express.post("/lawin/api/admin/reset-progress", requireAdmin, async (req, res) => {
    const result = persistence.resetAllPlayerProgress();
    profileStore.resetAllAccountProfilesFromTemplate();
    const accountIds = persistence.listAccounts().map((account) => account.id);
    profileStore.seedAccountProfiles(accountIds);
    res.json({
        ok: true,
        result: {
            ...result,
            profileStoresReset: true,
            profileStoresSeeded: accountIds.length
        }
    });
});

module.exports = express;
