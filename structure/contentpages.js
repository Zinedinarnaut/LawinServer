const Express = require("express");
const express = Express.Router();
const functions = require("./functions.js");
const persistence = require("./persistence.js");

function localized(value) {
    if (typeof value === "object" && value !== null) return value;
    return { en: String(value || "") };
}

function toNewsMessage(entry) {
    return {
        image: entry.image || "https://fortnite-public-service-prod11.ol.epicgames.com/images/lawin.jpg",
        hidden: false,
        _type: "CommonUI Simple Message Base",
        adspace: entry.adspace || "CUSTOM",
        title: localized(entry.title || "Custom News"),
        body: entry.body || "",
        spotlight: false
    };
}

function toMotdItem(entry) {
    const title = entry.title || "Custom News";
    const body = entry.body || "";
    const image = entry.image || "https://fortnite-public-service-prod11.ol.epicgames.com/images/motd.png";
    const tabTitleOverride = entry.tabTitleOverride || "Custom";
    return {
        contentType: "content-item",
        contentId: entry.id || `custom-${Date.now()}`,
        tcId: entry.id || `custom-${Date.now()}`,
        contentFields: {
            body: localized(body),
            FullScreenBody: localized(body),
            entryType: entry.websiteURL ? "Website" : "Text",
            image: [
                {
                    width: 1920,
                    height: 1080,
                    url: image
                }
            ],
            FullScreenBackground: {
                Image: [
                    {
                        width: 1920,
                        height: 1080,
                        url: image
                    }
                ],
                _type: "FullScreenBackground"
            },
            tabTitleOverride: tabTitleOverride,
            TeaserTitle: localized(title),
            tileImage: [
                {
                    width: 1024,
                    height: 512,
                    url: image
                }
            ],
            TeaserBackground: {
                Image: [
                    {
                        width: 1024,
                        height: 512,
                        url: image
                    }
                ],
                _type: "TeaserBackground"
            },
            title: localized(title),
            FullScreenTitle: localized(title),
            VerticalTextLayout: false,
            videoAutoplay: false,
            videoLoop: false,
            videoMute: false,
            videoStreamingEnabled: false,
            websiteButtonText: entry.websiteURL ? "Open" : "",
            websiteURL: entry.websiteURL || ""
        },
        contentHash: `custom-${entry.id || Date.now()}`,
        contentSchemaName: "MotdWebsiteNewsWithVideo"
    };
}

express.get("/content/api/pages/fortnite-game/spark-tracks", async (req, res) => {
    const sparkTracks = require("./../responses/Athena/sparkTracks.json");

    res.json(sparkTracks)
})

express.get("/content/api/pages/fortnite-game/radio-stations", async (req, res) => {
    res.json({
        "_title": "Radio Stations",
        "radioStationList": {
            "_type": "RadioStationList",
            "stations": [
                {
                    "resourceID": "QWGQAynCdixzoLIdJl",
                    "stationImage": "https://fortnite-public-service-prod11.ol.epicgames.com/images/lawinpfp.png",
                    "_type": "RadioStationItem",
                    "title": {
                        "ar": "الحفل الملكي",
                        "de": "Party Royale",
                        "en": "Party Royale",
                        "es": "Fiesta magistral",
                        "es-419": "Fiesta campal",
                        "fr": "Fête royale",
                        "it": "Party Reale",
                        "ja": "パーティーロイヤル",
                        "ko": "파티로얄",
                        "pl": "Królewska Impreza",
                        "pt-BR": "Festa Royale",
                        "ru": "Королевская вечеринка",
                        "tr": "Çılgın Parti",
                        "zh-CN": "空降派对",
                        "zh-Hant": "空降派對"
                    }
                }
            ]
        },
        "_noIndex": false,
        "_activeDate": "2024-06-13T10:00:00.000Z",
        "lastModified": "2024-06-12T20:12:56.271Z",
        "_locale": "en-US",
        "_templateName": "FortniteGameRadioStations",
        "_suggestedPrefetch": []
    })
})

express.get("/content/api/pages/fortnite-game/seasonpasses", async (req, res) => {
    const seasonPasses = require("./../responses/Athena/seasonPasses.json");
    functions.chooseTranslationsInJSON(seasonPasses, req)

    res.json(seasonPasses)
})

express.get("/content/api/pages/*", async (req, res) => {
    const contentpages = functions.getContentPages(req);
    const news = persistence.getNews();

    if (typeof news.loginMessage === "string" && news.loginMessage.trim()) {
        try {
            contentpages.loginmessage.loginmessage.message.body = localized(news.loginMessage);
        } catch (err) {}
    }

    const brCustom = (news.battleroyalenews || []).filter((item) => item.enabled !== false);
    const stwCustom = (news.savetheworldnews || []).filter((item) => item.enabled !== false);

    if (brCustom.length > 0) {
        contentpages.battleroyalenews.news.messages = brCustom.map(toNewsMessage).concat(contentpages.battleroyalenews.news.messages || []);
    }
    if (stwCustom.length > 0) {
        contentpages.savetheworldnews.news.messages = stwCustom.map(toNewsMessage).concat(contentpages.savetheworldnews.news.messages || []);
    }

    res.json(contentpages)
})

express.post("/api/v1/fortnite-br/*/target", async (req, res) => {
    const motd = JSON.parse(JSON.stringify(require("./../responses/Athena/motd.json")));
    const news = persistence.getNews();
    var language = req.body.language || (req.body.parameters && req.body.parameters.language);
    functions.chooseTranslationsInJSON(motd, req, language)

    if (req.body.hasOwnProperty("tags")) {
        motd.contentItems.forEach(item => {
            item.placements = [];
            req.body.tags.forEach(tag => {
                item.placements.push({
                    "trackingId": "lawinstrackingidlol",
                    "tag": tag,
                    "position": 0
                })
            })
        })    
    }

    const customMotd = (news.motd || []).filter((item) => item.enabled !== false);
    if (customMotd.length > 0) {
        motd.contentItems = customMotd.map(toMotdItem).concat(motd.contentItems || []);
    }
    
    res.json(motd)
})

module.exports = express;
