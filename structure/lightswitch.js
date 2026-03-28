const Express = require("express");
const express = Express.Router();
const persistence = require("./persistence.js");

function toLightswitchPayload() {
    const services = persistence.getServiceStatus();
    const lightswitch = services.lightswitch || { status: "UP", message: "Fortnite is online" };
    const status = lightswitch.status === "DOWN" ? "DOWN" : "UP";

    return {
        serviceInstanceId: "fortnite",
        status: status,
        message: lightswitch.message || (status === "UP" ? "Fortnite is online" : "Fortnite is under maintenance"),
        maintenanceUri: null,
        overrideCatalogIds: [
            "a7f138b2e51945ffbfdacc1af0541053"
        ],
        allowedActions: status === "UP" ? ["PLAY", "DOWNLOAD"] : ["DOWNLOAD"],
        banned: false,
        launcherInfoDTO: {
            appName: "Fortnite",
            catalogItemId: "4fe75bbc5a674f4f9b356b5c90567da5",
            namespace: "fn"
        }
    };
}

express.get("/lightswitch/api/service/Fortnite/status", async (req, res) => {
    res.json(toLightswitchPayload());
});

express.get("/lightswitch/api/service/bulk/status", async (req, res) => {
    res.json([toLightswitchPayload()]);
});

module.exports = express;
