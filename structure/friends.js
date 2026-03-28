const Express = require("express");
const express = Express.Router();
const functions = require("./functions.js");
const persistence = require("./persistence.js");

function toSummaryPayload(accountId, friends) {
    return {
        friends: friends.map((friend) => ({
            accountId: friend.accountId,
            groups: [],
            mutual: 0,
            alias: "",
            note: "",
            favorite: !!friend.favorite,
            created: friend.created
        })),
        incoming: [],
        outgoing: [],
        suggested: [],
        blocklist: [],
        settings: {}
    };
}

express.get("/friends/api/v1/*/settings", async (req, res) => {
    res.json({});
});

express.get("/friends/api/v1/*/blocklist", async (req, res) => {
    res.json([]);
});

express.get("/friends/api/public/friends/:accountId", async (req, res) => {
    const memory = functions.GetVersionInfo(req);
    const account = persistence.ensureAccount(req.params.accountId, req.params.accountId);
    const friends = persistence.getFriends(account.id);

    if (memory.season >= 7) {
        return res.json(friends.filter((friend) => friend.accountId !== account.id));
    }
    res.json(friends);
});

express.get("/friends/api/v1/:accountId/summary", async (req, res) => {
    const account = persistence.ensureAccount(req.params.accountId, req.params.accountId);
    const friends = persistence.getFriends(account.id);
    res.json(toSummaryPayload(account.id, friends));
});

express.get("/friends/api/public/list/fortnite/*/recentPlayers", async (req, res) => {
    res.json([]);
});

express.get("/friends/api/public/blocklist/*", async (req, res) => {
    res.json({
        blockedUsers: []
    });
});

module.exports = express;
