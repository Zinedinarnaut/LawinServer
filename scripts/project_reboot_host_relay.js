#!/usr/bin/env node
"use strict";

const express = require("express");
const { spawn } = require("child_process");

const app = express();
app.use(express.json());

const port = Number(process.env.PR_RELAY_PORT || 4567);
const bindAddress = process.env.PR_RELAY_BIND || "0.0.0.0";
const apiKey = process.env.PR_RELAY_API_KEY || "";

const sessions = new Map();

function normalizeMode(value) {
    return (value || "STW").toString().toUpperCase() === "BR" ? "BR" : "STW";
}

function getTemplate(mode) {
    if (mode === "BR") return process.env.PR_RELAY_BR_CMD || "";
    return process.env.PR_RELAY_STW_CMD || "";
}

function applyTemplate(template, payload) {
    const replacements = {
        mode: normalizeMode(payload.mode),
        sessionId: payload.sessionId || "",
        stwSessionId: payload.stwSessionId || "",
        missionId: payload.missionId || "",
        playlistName: payload.playlistName || "",
        accountId: payload.accountId || "",
        ownerId: payload.ownerId || ""
    };

    return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
        const value = replacements[key];
        return value === undefined || value === null ? "" : String(value);
    });
}

function requireApiKey(req, res, next) {
    if (!apiKey) return next();
    const incoming = req.headers["x-api-key"] || "";
    if (incoming !== apiKey) {
        return res.status(401).json({
            ok: false,
            error: "Unauthorized."
        });
    }
    return next();
}

app.get("/health", (req, res) => {
    res.json({
        ok: true,
        uptimeSec: Math.floor(process.uptime()),
        sessions: sessions.size
    });
});

app.post("/launch", requireApiKey, (req, res) => {
    const mode = normalizeMode(req.body.mode || "STW");
    const template = getTemplate(mode);
    const sessionId = (req.body.sessionId || "").toString().trim() || `relay_${Date.now()}`;

    if (!template) {
        return res.status(400).json({
            ok: false,
            error: `Missing command template for mode ${mode}.`,
            expectedEnv: mode === "BR" ? "PR_RELAY_BR_CMD" : "PR_RELAY_STW_CMD"
        });
    }

    const command = applyTemplate(template, {
        ...req.body,
        mode: mode,
        sessionId: sessionId
    });

    try {
        const child = spawn("/bin/bash", ["-lc", command], {
            detached: true,
            stdio: "ignore"
        });
        child.unref();

        sessions.set(sessionId, {
            pid: child.pid,
            mode: mode,
            command: command,
            startedAt: new Date().toISOString()
        });

        return res.json({
            ok: true,
            sessionId: sessionId,
            pid: child.pid,
            hostAddress: process.env.PR_RELAY_HOST_ADDRESS || "",
            hostPort: Number(process.env.PR_RELAY_HOST_PORT || 0),
            mode: mode
        });
    } catch (err) {
        return res.status(500).json({
            ok: false,
            error: err.message
        });
    }
});

app.post("/stop/:sessionId", requireApiKey, (req, res) => {
    const sessionId = req.params.sessionId;
    const session = sessions.get(sessionId);
    if (!session) {
        return res.status(404).json({
            ok: false,
            error: "Session not found."
        });
    }

    try {
        process.kill(session.pid, "SIGTERM");
    } catch (err) {
        // already exited
    }

    sessions.delete(sessionId);

    return res.json({
        ok: true,
        sessionId: sessionId
    });
});

app.listen(port, bindAddress, () => {
    console.log(`[project-reboot-host-relay] listening on ${bindAddress}:${port}`);
});

