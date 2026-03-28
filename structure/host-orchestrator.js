const { spawn } = require("child_process");
const persistence = require("./persistence.js");

function normalizeMode(value) {
    return (value || "STW").toString().toUpperCase() === "BR" ? "BR" : "STW";
}

function templateForMode(mode) {
    if (mode === "BR") {
        return process.env.LAWIN_PR_BR_CMD || "";
    }
    return process.env.LAWIN_PR_STW_CMD || "";
}

function applyTemplate(template, payload = {}) {
    const replacements = {
        mode: normalizeMode(payload.mode || "STW"),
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

async function launchMatch(payload = {}) {
    const mode = normalizeMode(payload.mode || "STW");
    const settings = persistence.getHostOrchestratorSettings();

    const baseSession = persistence.createHostSession({
        mode: mode,
        provider: settings.provider || "project_reboot",
        status: "QUEUED",
        source: payload.source || "manual",
        accountId: payload.accountId || "",
        ownerId: payload.ownerId || "",
        stwSessionId: payload.stwSessionId || "",
        missionId: payload.missionId || "",
        playlistName: payload.playlistName || "",
        metadata: payload.metadata || {}
    });

    if (!settings.enabled || settings.dryRun) {
        return persistence.updateHostSession(baseSession.id, {
            status: settings.enabled ? "DRY_RUN" : "DISABLED",
            notes: settings.enabled
                ? "Host orchestrator dry-run is enabled; no process launched."
                : "Host orchestrator is disabled; no process launched."
        });
    }

    if ((settings.mode || "local_script").toLowerCase() === "remote_http" && settings.remoteBaseUrl) {
        const body = {
            sessionId: baseSession.id,
            ...payload,
            mode: mode
        };

        try {
            const response = await fetch(`${settings.remoteBaseUrl.replace(/\/+$/, "")}/launch`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(process.env.LAWIN_PR_REMOTE_API_KEY ? { "x-api-key": process.env.LAWIN_PR_REMOTE_API_KEY } : {})
                },
                body: JSON.stringify(body)
            });
            const text = await response.text();
            let parsed = {};
            try {
                parsed = text ? JSON.parse(text) : {};
            } catch (err) {
                parsed = { raw: text };
            }

            if (!response.ok) {
                return persistence.updateHostSession(baseSession.id, {
                    status: "FAILED",
                    notes: `Remote launch failed (${response.status})`,
                    metadata: {
                        responseStatus: response.status,
                        remoteResponse: parsed
                    }
                });
            }

            return persistence.updateHostSession(baseSession.id, {
                status: "STARTED",
                hostAddress: parsed.hostAddress || payload.hostAddress || "",
                hostPort: Number(parsed.hostPort || payload.hostPort || 0),
                notes: "Remote host launch accepted.",
                startedAt: new Date().toISOString(),
                metadata: {
                    remoteResponse: parsed
                }
            });
        } catch (err) {
            return persistence.updateHostSession(baseSession.id, {
                status: "FAILED",
                notes: `Remote launch error: ${err.message}`
            });
        }
    }

    const commandTemplate = templateForMode(mode);
    if (!commandTemplate) {
        return persistence.updateHostSession(baseSession.id, {
            status: "FAILED",
            notes: `No local command template configured for ${mode}.`
        });
    }

    const command = applyTemplate(commandTemplate, {
        ...payload,
        mode: mode
    });

    try {
        const child = spawn("/bin/zsh", ["-lc", command], {
            detached: true,
            stdio: "ignore"
        });
        child.unref();

        const hostAddress = (payload.hostAddress || process.env.LAWIN_GAMESERVER_IP || "").toString().trim();
        const parsedPort = Number(payload.hostPort || process.env.LAWIN_GAMESERVER_PORT || 0);
        const hostPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 0;

        return persistence.updateHostSession(baseSession.id, {
            status: "STARTED",
            hostAddress: hostAddress || baseSession.hostAddress || "",
            hostPort: hostPort || Number(baseSession.hostPort || 0),
            processId: child.pid,
            processCommand: command,
            notes: "Local host process launched.",
            startedAt: new Date().toISOString()
        });
    } catch (err) {
        return persistence.updateHostSession(baseSession.id, {
            status: "FAILED",
            notes: `Local launch error: ${err.message}`,
            processCommand: command
        });
    }
}

function stopMatch(hostSessionId) {
    const hostSession = persistence.getHostSession(hostSessionId);
    if (!hostSession) {
        return { ok: false, error: "Host session not found." };
    }

    const pid = Number(hostSession.processId || 0);
    if (pid > 0) {
        try {
            process.kill(pid, "SIGTERM");
        } catch (err) {
            // The process may already be gone.
        }
    }

    const updated = persistence.updateHostSession(hostSessionId, {
        status: "STOPPED",
        endedAt: new Date().toISOString(),
        notes: pid > 0 ? "Stop requested for local process." : "Marked as stopped."
    });

    return { ok: true, hostSession: updated };
}

module.exports = {
    launchMatch,
    stopMatch
};
