const Express = require("express");
const express = Express();
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const cookieParser = require("cookie-parser");
const globalChatRouter = require("./structure/globalchat.js");
const datastores = require("./structure/datastores.js");
const persistence = require("./structure/persistence.js");
const adminAuth = require("./structure/admin-auth.js");
const verbose = process.env.LAWIN_VERBOSE === "1";

dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, ".env.datastores"), override: false });

express.use(Express.json());
express.use(Express.urlencoded({ extended: true }));
express.use(Express.static('public'));
express.use(cookieParser());
express.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Admin-Key, X-Lawin-Account");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") {
        res.status(204);
        return res.end();
    }
    return next();
});
if (verbose) {
    express.use((req, res, next) => {
        const start = Date.now();
        res.on("finish", () => {
            console.log(`[lawin] ${res.statusCode} ${req.method} ${req.originalUrl} (${Date.now() - start}ms)`);
        });
        next();
    });
}

express.use(require("./structure/party.js"));
express.use(require("./structure/discovery.js"))
express.use(require("./structure/privacy.js"));
express.use(require("./structure/timeline.js"));
express.use(require("./structure/user.js"));
express.use(require("./structure/control.js"));
express.use(require("./structure/contentpages.js"));
express.use(globalChatRouter);
express.use(require("./structure/friends.js"));
express.use(require("./structure/main.js"));
express.use(require("./structure/storefront.js"));
express.use(require("./structure/version.js"));
express.use(require("./structure/lightswitch.js"));
express.use(require("./structure/affiliate.js"));
express.use(require("./structure/matchmaking.js"));
express.use(require("./structure/cloudstorage.js"));
express.use(require("./structure/mcp.js"));

const port = process.env.PORT || 3551;

async function startServer() {
    await datastores.initializeDatastores();
    await persistence.initializePersistenceStore();
    await adminAuth.initializeAdminAuthStore();

    express.listen(port, () => {
        console.log("LawinServer started listening on port", port);

        require("./structure/xmpp.js");
        globalChatRouter.startGlobalChatServer();
    }).on("error", (err) => {
        if (err.code == "EADDRINUSE") console.log(`\x1b[31mERROR\x1b[0m: Port ${port} is already in use!`);
        else throw err;

        process.exit(0);
    });
}

startServer().catch((err) => {
    console.error(`\x1b[31mERROR\x1b[0m: Failed to start LawinServer: ${err.message}`);
    process.exit(1);
});

try {
    if (!fs.existsSync(path.join(process.env.LOCALAPPDATA, "LawinServer"))) fs.mkdirSync(path.join(process.env.LOCALAPPDATA, "LawinServer"));
} catch (err) {
    // fallback
    if (!fs.existsSync(path.join(__dirname, "ClientSettings"))) fs.mkdirSync(path.join(__dirname, "ClientSettings"));
}

// if endpoint not found, return this error
express.use((req, res, next) => {
    var XEpicErrorName = "errors.com.lawinserver.common.not_found";
    var XEpicErrorCode = 1004;

    res.set({
        'X-Epic-Error-Name': XEpicErrorName,
        'X-Epic-Error-Code': XEpicErrorCode
    });

    res.status(404);
    res.json({
        "errorCode": XEpicErrorName,
        "errorMessage": "Sorry the resource you were trying to find could not be found",
        "numericErrorCode": XEpicErrorCode,
        "originatingService": "any",
        "intent": "prod"
    });
});
