const Express = require("express");
const WebSocket = require("ws");
const persistence = require("./persistence.js");
const resolver = require("./account-resolver.js");
const datastores = require("./datastores.js");

const router = Express.Router();
const wsClients = new Set();
const CHAT_CHANNEL = "lawin:chat:global";
let redisSubscribed = false;

let started = false;
let wss = null;

function broadcast(payload) {
    const encoded = JSON.stringify(payload);
    for (const client of wsClients) {
        if (client.readyState === WebSocket.OPEN) {
            client.send(encoded);
        }
    }
}

async function emitChatMessage(entry) {
    const payload = {
        type: "message",
        message: entry
    };

    if (datastores.isRedisReady()) {
        try {
            await datastores.publish(CHAT_CHANNEL, payload);
            return;
        } catch (err) {
            // fall back to local broadcast
        }
    }

    broadcast(payload);
}

function startGlobalChatServer() {
    if (started) return;
    started = true;

    const wsPort = Number(process.env.LAWIN_CHAT_WS_PORT || 3552);
    wss = new WebSocket.Server({ port: wsPort }, () => {
        console.log(`Global chat websocket started listening on port ${wsPort}`);
    });

    wss.on("connection", (socket) => {
        wsClients.add(socket);

        socket.send(JSON.stringify({
            type: "history",
            messages: persistence.getGlobalChatMessages(100)
        }));

        socket.on("message", async (raw) => {
            if (!raw) return;
            const serviceStatus = persistence.getServiceStatus();
            if (serviceStatus.chat && serviceStatus.chat.status === "DOWN") {
                socket.send(JSON.stringify({
                    type: "error",
                    error: serviceStatus.chat.message || "Chat is down."
                }));
                return;
            }

            let payload = null;
            try {
                payload = JSON.parse(raw.toString());
            } catch (err) {
                socket.send(JSON.stringify({
                    type: "error",
                    error: "Payload must be valid JSON."
                }));
                return;
            }

            const text = (payload.text || "").toString().trim();
            if (!text) return;

            const token = payload.token || "";
            const account = persistence.getAccountByToken(token) || persistence.findAccountByIdentifier(payload.accountId || payload.username || "Server");
            const entry = persistence.addGlobalChatMessage({
                from: account ? account.displayName : "Server",
                text: text
            });
            if (!entry) return;
            await emitChatMessage(entry);
        });

        socket.on("close", () => wsClients.delete(socket));
        socket.on("error", () => wsClients.delete(socket));
    });

    wss.on("error", (err) => {
        console.log(`Global chat websocket failed to start: ${err.message}`);
    });

    if (datastores.isRedisReady() && !redisSubscribed) {
        redisSubscribed = true;
        void datastores.subscribe(CHAT_CHANNEL, async (payload) => {
            if (payload && typeof payload === "object" && payload.type === "message") {
                broadcast(payload);
                return;
            }
            broadcast({
                type: "message",
                message: payload
            });
        });
    }
}

router.get("/lawin/api/chat/ws-info", async (req, res) => {
    const wsPort = Number(process.env.LAWIN_CHAT_WS_PORT || 3552);
    res.json({
        wsUrl: `ws://127.0.0.1:${wsPort}`,
        started: started
    });
});

router.post("/lawin/api/chat/global/send", async (req, res) => {
    const serviceStatus = persistence.getServiceStatus();
    if (serviceStatus.chat && serviceStatus.chat.status === "DOWN") {
        return res.status(503).json({
            error: serviceStatus.chat.message || "Chat is down."
        });
    }

    const account = resolver.resolveAccountFromRequest(req, { allowAutoCreate: true });
    if (!account) {
        return res.status(401).json({
            error: "Could not resolve account."
        });
    }
    const entry = persistence.addGlobalChatMessage({
        from: account.displayName,
        text: req.body.text
    });
    if (!entry) {
        return res.status(400).json({
            error: "Message text is required."
        });
    }

    await emitChatMessage(entry);

    res.json({
        ok: true,
        message: entry
    });
});

router.startGlobalChatServer = startGlobalChatServer;

module.exports = router;
