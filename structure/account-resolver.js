const fs = require("fs");
const path = require("path");
const iniparser = require("ini");
const persistence = require("./persistence.js");

const config = iniparser.parse(fs.readFileSync(path.join(__dirname, "..", "Config", "config.ini"), "utf-8"));

function isRegisteredOnlyMode() {
    const raw = (process.env.LAWIN_AUTH_REQUIRE_REGISTERED || "1").toString().trim().toLowerCase();
    return raw !== "0" && raw !== "false" && raw !== "off";
}

function extractBearerToken(req) {
    const auth = req.headers.authorization || req.headers.Authorization || "";
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
        return auth.slice(7).trim();
    }
    if (typeof req.query.access_token === "string") return req.query.access_token;
    if (typeof req.body.access_token === "string") return req.body.access_token;
    if (typeof req.cookies.access_token === "string") return req.cookies.access_token;
    return "";
}

function getDefaultDisplayName() {
    const configured = (config.Config && config.Config.displayName) || "LawinServer";
    return configured || "LawinServer";
}

function extractProfileAccountId(req) {
    const url = req.originalUrl || "";
    const match = url.match(/\/fortnite\/api\/game\/v2\/profile\/([^\/?]+)/i);
    if (!match || !match[1]) return "";
    return decodeURIComponent(match[1]);
}

function pickIdentifier(req, options = {}) {
    const body = (req && req.body && typeof req.body === "object") ? req.body : {};
    const query = (req && req.query && typeof req.query === "object") ? req.query : {};
    const headers = (req && req.headers && typeof req.headers === "object") ? req.headers : {};
    const params = (req && req.params && typeof req.params === "object") ? req.params : {};
    const allowFallbackDisplayName = options.allowFallbackDisplayName !== false;

    return (
        params.accountId ||
        params.accountId2 ||
        extractProfileAccountId(req || {}) ||
        query.accountId ||
        query.username ||
        body.accountId ||
        body.username ||
        body.email ||
        headers["x-lawin-account"] ||
        (allowFallbackDisplayName ? getDefaultDisplayName() : "")
    );
}

function resolveAccountFromRequest(req, options = {}) {
    const strictRegisteredOnly = isRegisteredOnlyMode();
    const allowAutoCreateRequested = options.allowAutoCreate !== false;
    const allowAutoCreate = allowAutoCreateRequested && !strictRegisteredOnly;
    const token = extractBearerToken(req);
    if (token) {
        const fromSession = persistence.getAccountByToken(token);
        if (fromSession) return fromSession;
    }

    const identifier = pickIdentifier(req, { allowFallbackDisplayName: allowAutoCreate });
    if (!identifier) return null;
    if (allowAutoCreate) {
        const fallbackDisplayName = config.Config && config.Config.bUseConfigDisplayName ? getDefaultDisplayName() : "";
        return persistence.ensureAccount(identifier, fallbackDisplayName);
    }
    return persistence.findAccountByIdentifier(identifier);
}

module.exports = {
    extractBearerToken,
    resolveAccountFromRequest,
    getDefaultDisplayName,
    isRegisteredOnlyMode
};
