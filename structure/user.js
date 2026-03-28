const Express = require("express");
const express = Express.Router();
const fs = require("fs");
const path = require("path");
const iniparser = require("ini");
const persistence = require("./persistence.js");
const resolver = require("./account-resolver.js");

const config = iniparser.parse(fs.readFileSync(path.join(__dirname, "..", "Config", "config.ini")).toString());
const AUTH_REGISTERED_ONLY = resolver.isRegisteredOnlyMode();
const PRIMARY_ACCOUNT_IDENTIFIER = (process.env.LAWIN_PRIMARY_ACCOUNT || "").trim();

function cleanDisplayName(account, fallback = "LawinServer") {
    if (config.Config && config.Config.bUseConfigDisplayName) {
        return (config.Config.displayName || fallback).split("@")[0];
    }
    if (!account) return fallback;
    return (account.displayName || account.username || fallback).split("@")[0];
}

function toAccountObject(account) {
    const displayName = cleanDisplayName(account);
    const accountId = account ? account.id : displayName;

    return {
        id: accountId,
        displayName: displayName,
        name: "Lawin",
        email: (account && account.email) ? account.email : `${displayName}@lawin.com`,
        failedLoginAttempts: 0,
        lastLogin: account && account.lastLogin ? account.lastLogin : new Date().toISOString(),
        numberOfDisplayNameChanges: 0,
        ageGroup: "UNKNOWN",
        headless: false,
        country: "US",
        lastName: "Server",
        preferredLanguage: "en",
        canUpdateDisplayName: false,
        tfaEnabled: false,
        emailVerified: true,
        minorVerified: false,
        minorExpected: false,
        minorStatus: "NOT_MINOR",
        cabinedMode: false,
        hasHashedEmail: false
    };
}

function resolvePrimaryAccount() {
    if (PRIMARY_ACCOUNT_IDENTIFIER) {
        const primary = persistence.findAccountByIdentifier(PRIMARY_ACCOUNT_IDENTIFIER);
        if (primary) return primary;
    }
    return persistence.findPreferredPlayableAccount();
}

function resolveKnownAccount(req, options = {}) {
    const allowPrimaryFallback = options.allowPrimaryFallback !== false;
    const account = resolver.resolveAccountFromRequest(req, { allowAutoCreate: false });
    if (account) return account;
    if (allowPrimaryFallback) {
        return resolvePrimaryAccount();
    }
    return null;
}

function tokenResponse(account, token, includeScope = false) {
    const displayName = cleanDisplayName(account);
    const accountId = account.id;
    const base = {
        access_token: token,
        expires_in: 28800,
        expires_at: "9999-12-31T23:59:59.999Z",
        token_type: "bearer",
        refresh_token: token,
        refresh_expires: 86400,
        refresh_expires_at: "9999-12-31T23:59:59.999Z",
        account_id: accountId,
        client_id: "lawinsclientidlol",
        internal_client: true,
        client_service: "fortnite",
        displayName: displayName,
        app: "fortnite",
        in_app_id: accountId,
        device_id: "lawinsdeviceidlol"
    };
    if (includeScope) {
        base.scope = "basic_profile friends_list openid presence";
    }
    return base;
}

function normalizeLoginIdentifier(value) {
    const source = (value || "").toString().trim();
    if (!source) return "";
    if (source.includes("@")) {
        return source.split("@")[0];
    }
    return source;
}

function isLauncherPlaceholder(identifier) {
    const value = (identifier || "").toLowerCase();
    return value === "player" || value === "playerprojectreboot.dev";
}

function getAccountForLogin(req) {
    const username = req.body.username || req.body.email || req.body.accountId || req.query.username || req.query.accountId;
    const password = req.body.password || "";
    const identifier = normalizeLoginIdentifier(username);

    if (!identifier) {
        const preferred = resolvePrimaryAccount();
        if (preferred) return preferred;
        if (AUTH_REGISTERED_ONLY) return null;
        return resolver.resolveAccountFromRequest(req, { allowAutoCreate: true });
    }

    if (isLauncherPlaceholder(identifier)) {
        const preferred = resolvePrimaryAccount();
        if (preferred) return preferred;
        if (AUTH_REGISTERED_ONLY) return null;
    }

    const account = persistence.authenticateAccount(identifier, password);
    if (account) return account;

    if (AUTH_REGISTERED_ONLY) return null;
    return persistence.ensureAccount(identifier, identifier);
}

function sendAuthFailed(res) {
    return res.status(401).json({
        errorCode: "errors.com.epicgames.account.oauth.invalid_grant",
        errorMessage: "Invalid account credentials.",
        messageVars: [],
        numericErrorCode: 18031,
        originatingService: "account",
        intent: "prod"
    });
}

function trimTrailingSlash(value) {
    return value.replace(/\/+$/, "");
}

function patchSdkV1ForLocalRouting(sdk) {
    const apiBase = trimTrailingSlash(process.env.LAWIN_API_BASE_URL || "http://127.0.0.1:3551");
    const wsBase = trimTrailingSlash(process.env.LAWIN_WS_BASE_URL || "ws://127.0.0.1");
    const chatBase = `${apiBase}/fortnite/api/game/v2/chat`;

    if (!sdk.client || typeof sdk.client !== "object") sdk.client = {};
    if (!sdk.client.TextChatServerFN || typeof sdk.client.TextChatServerFN !== "object") sdk.client.TextChatServerFN = {};
    sdk.client.TextChatServerFN.TextChatGatewayServerURL = chatBase;

    if (!sdk.client["Messaging.XMPP"] || typeof sdk.client["Messaging.XMPP"] !== "object") sdk.client["Messaging.XMPP"] = {};
    sdk.client["Messaging.XMPP"].ServerAddr = wsBase;
    sdk.client["Messaging.XMPP"].ServerPort = 80;
    sdk.client["Messaging.XMPP"].Domain = "prod.ol.epicgames.com";

    if (!sdk.client.XMPP || typeof sdk.client.XMPP !== "object") sdk.client.XMPP = {};
    sdk.client.XMPP.bEnabled = true;
    sdk.client.XMPP.bEnableWebsockets = true;

    if (!sdk.services || typeof sdk.services !== "object") sdk.services = {};

    if (!sdk.services.TextChatTrustedServerFNService || typeof sdk.services.TextChatTrustedServerFNService !== "object") {
        sdk.services.TextChatTrustedServerFNService = {};
    }
    sdk.services.TextChatTrustedServerFNService.BaseUrl = chatBase;

    if (!sdk.services.TextChatFNService || typeof sdk.services.TextChatFNService !== "object") {
        sdk.services.TextChatFNService = {};
    }
    sdk.services.TextChatFNService.BaseUrl = chatBase;

    if (!sdk.services.TextChatGatewayServerFNService || typeof sdk.services.TextChatGatewayServerFNService !== "object") {
        sdk.services.TextChatGatewayServerFNService = {};
    }
    sdk.services.TextChatGatewayServerFNService.BaseUrl = chatBase;
}

express.get("/account/api/public/account", async (req, res) => {
    const response = [];
    if (typeof req.query.accountId === "string") {
        const requested = req.query.accountId.includes("@") ? req.query.accountId.split("@")[0] : req.query.accountId;
        const account = persistence.findAccountByIdentifier(requested);
        response.push({
            id: requested,
            displayName: cleanDisplayName(account, requested),
            externalAuths: {}
        });
    }

    if (Array.isArray(req.query.accountId)) {
        for (const accountId of req.query.accountId) {
            const requested = accountId.includes("@") ? accountId.split("@")[0] : accountId;
            const account = persistence.findAccountByIdentifier(requested);
            response.push({
                id: requested,
                displayName: cleanDisplayName(account, requested),
                externalAuths: {}
            });
        }
    }

    res.json(response);
});

express.get("/account/api/public/account/:accountId", async (req, res) => {
    const requested = req.params.accountId.includes("@") ? req.params.accountId.split("@")[0] : req.params.accountId;
    const account = persistence.findAccountByIdentifier(requested);
    const payload = toAccountObject(account);
    payload.id = requested;
    payload.displayName = cleanDisplayName(account, requested);
    payload.email = account && account.email ? account.email : `${requested}@lawin.com`;
    res.json(payload);
});

express.get("/sdk/v1/*", async (req, res) => {
    const sdk = JSON.parse(JSON.stringify(require("./../responses/sdkv1.json")));
    patchSdkV1ForLocalRouting(sdk);
    res.json(sdk);
});

express.post("/auth/v1/oauth/token", async (req, res) => {
    const account = getAccountForLogin(req);
    if (!account) return sendAuthFailed(res);
    const token = persistence.createSession(account.id, { clientId: "auth-v1" });
    res.cookie("access_token", token, { httpOnly: false });

    res.json({
        access_token: token,
        token_type: "bearer",
        expires_in: 28800,
        expires_at: "9999-12-31T23:59:59.999Z",
        nonce: "lawinserver",
        features: ["AntiCheat", "CommerceService", "Connect", "ContentService", "Ecom", "EpicConnect", "Inventories", "LockerService", "MagpieService", "Matchmaking Service", "PCBService", "QuestService", "Stats"],
        deployment_id: "lawinsdeploymentidlol",
        organization_id: "lawinsorganizationidlol",
        organization_user_id: "lawinsorganisationuseridlol",
        product_id: "prod-fn",
        product_user_id: account.id,
        product_user_id_created: false,
        id_token: token,
        sandbox_id: "fn"
    });
});

express.get("/epic/id/v2/sdk/accounts", async (req, res) => {
    const account = resolveKnownAccount(req, { allowPrimaryFallback: true });
    if (!account) return sendAuthFailed(res);
    res.json([{
        accountId: account.id,
        displayName: cleanDisplayName(account),
        preferredLanguage: "en",
        cabinedMode: false,
        empty: false
    }]);
});

express.post("/epic/oauth/v2/token", async (req, res) => {
    const account = getAccountForLogin(req);
    if (!account) return sendAuthFailed(res);
    const token = persistence.createSession(account.id, { clientId: "epic-oauth-v2" });
    res.cookie("access_token", token, { httpOnly: false });
    res.json(tokenResponse(account, token, true));
});

express.get("/account/api/public/account/*/externalAuths", async (req, res) => {
    res.json([]);
});

express.delete("/account/api/oauth/sessions/kill", async (req, res) => {
    const token = resolver.extractBearerToken(req);
    if (token) persistence.deleteSession(token);
    res.status(204);
    res.end();
});

express.delete("/account/api/oauth/sessions/kill/*", async (req, res) => {
    const account = resolver.resolveAccountFromRequest(req, { allowAutoCreate: false });
    if (account) persistence.deleteSessionsForAccount(account.id);
    res.status(204);
    res.end();
});

express.get("/account/api/oauth/verify", async (req, res) => {
    const token = resolver.extractBearerToken(req);
    const account = persistence.getAccountByToken(token);
    if (!account) return sendAuthFailed(res);

    res.json({
        token: token || "lawinstokenlol",
        session_id: "3c3662bcb661d6de679c636744c66b62",
        token_type: "bearer",
        client_id: "lawinsclientidlol",
        internal_client: true,
        client_service: "fortnite",
        account_id: account.id,
        expires_in: 28800,
        expires_at: "9999-12-02T01:12:01.100Z",
        auth_method: "exchange_code",
        display_name: cleanDisplayName(account),
        app: "fortnite",
        in_app_id: account.id,
        device_id: "lawinsdeviceidlol"
    });
});

express.post("/account/api/oauth/token", async (req, res) => {
    const account = getAccountForLogin(req);
    if (!account) return sendAuthFailed(res);
    const token = persistence.createSession(account.id, { clientId: "account-oauth-token" });
    res.cookie("access_token", token, { httpOnly: false });
    res.json(tokenResponse(account, token));
});

express.post("/account/api/oauth/exchange", async (req, res) => {
    const account = resolveKnownAccount(req, { allowPrimaryFallback: false });
    if (!account) return sendAuthFailed(res);
    const token = persistence.createSession(account.id, { clientId: "account-oauth-exchange" });
    res.json({
        code: token,
        creatingClientId: "lawinsclientidlol",
        expiresInSeconds: 300
    });
});

express.get("/account/api/epicdomains/ssodomains", async (req, res) => {
    res.json([
        "unrealengine.com",
        "unrealtournament.com",
        "fortnite.com",
        "epicgames.com"
    ]);
});

express.post("/fortnite/api/game/v2/tryPlayOnPlatform/account/*", async (req, res) => {
    res.setHeader("Content-Type", "text/plain");
    res.send(true);
});

module.exports = express;
