const functions = require("./functions.js");
const persistence = require("./persistence.js");
const hostOrchestrator = require("./host-orchestrator.js");

module.exports = async (ws, options = {}) => {
  const mode = ((options.mode || "BR").toString().toUpperCase() === "STW") ? "STW" : "BR";
  const isStw = mode === "STW";
  const matchmakingMode = isStw ? "STW" : "BR";

  const services = persistence.getServiceStatus();
  if (services.matchmaking && services.matchmaking.status === "DOWN") {
    safeSend(ws, {
      payload: {
        state: "Error",
        reason: services.matchmaking.message || "Matchmaking is disabled."
      },
      name: "StatusUpdate"
    });
    ws.close();
    return;
  }

  const brSettings = persistence.getMatchmakingSettings();
  const stwSettings = persistence.getStwMatchmakingSettings();
  const botCount = Math.max(0, Number(brSettings.botsPerMatch || 0));

  const stwContext = isStw ? ensureStwSessionContext(options, stwSettings) : null;
  const stwSession = stwContext ? stwContext.session : null;
  const stwParticipants = stwSession ? stwSession.participants || [] : [];
  const connectedPlayers = isStw ? Math.max(1, stwParticipants.length) : botCount + 1;
  const maxPlayers = isStw
    ? Math.max(1, Math.min(4, Number((stwSession && stwSession.maxPlayers) || stwSettings.maxPlayers || 4)))
    : Math.max(1, Number(brSettings.maxPublicPlayers || 100));
  const queuedPlayers = Math.max(0, maxPlayers - connectedPlayers);
  const autoStartSeconds = isStw
    ? Math.max(0, Number(stwSettings.autoStartSeconds || 0))
    : 0;

  const ticketId = functions.MakeID().replace(/-/gi, "");
  const matchId = functions.MakeID().replace(/-/gi, "");
  const sessionId = isStw && stwSession ? stwSession.id : functions.MakeID().replace(/-/gi, "");

  sendConnecting();
  await functions.sleep(800);
  sendWaiting();
  await functions.sleep(1000);
  sendQueued();

  const queueDelayMs = isStw
    ? Math.min(8000, Math.max(500, autoStartSeconds * 1000 || 500))
    : 2500;
  await functions.sleep(queueDelayMs);

  if (isStw && stwSession && stwSession.status === "QUEUED") {
    const started = persistence.startStwMission(stwSession.id);
    const orchestratorSettings = persistence.getHostOrchestratorSettings();
    const shouldAutoLaunch = orchestratorSettings.autoLaunchStw !== false;
    if (started && started.ok && shouldAutoLaunch) {
      const existing = persistence.listHostSessions({ mode: "STW", limit: 200 }).find((session) => {
        if (!session || session.stwSessionId !== stwSession.id) return false;
        const status = (session.status || "").toUpperCase();
        return status === "QUEUED" || status === "STARTED" || status === "DRY_RUN";
      });

      const anyActive = persistence.listHostSessions({ mode: "STW", limit: 200 }).find((session) => {
        if (!session) return false;
        const status = (session.status || "").toUpperCase();
        if (status !== "QUEUED" && status !== "STARTED" && status !== "DRY_RUN") return false;
        if (status !== "STARTED") return true;
        const pid = Number(session.processId || 0);
        if (!Number.isFinite(pid) || pid <= 0) return true;
        try {
          process.kill(pid, 0);
          return true;
        } catch (err) {
          persistence.updateHostSession(session.id, {
            status: "FAILED",
            notes: "Host process is no longer running."
          });
          return false;
        }
      });

      if (!existing && !anyActive) {
        void hostOrchestrator.launchMatch({
          mode: "STW",
          ownerId: stwSession.ownerId || "",
          stwSessionId: stwSession.id,
          missionId: stwSession.missionId || "",
          playlistName: "Campaign_Default",
          source: "matchmaker",
          metadata: {
            zoneName: stwSession.zoneName || "",
            difficulty: stwSession.difficulty || "Normal"
          }
        });
      }
    }
  }

  sendSessionAssignment();
  await functions.sleep(1200);
  sendJoin();

  function sendConnecting() {
    safeSend(ws, {
      payload: {
        state: "Connecting",
      },
      name: "StatusUpdate",
    });
  }

  function sendWaiting() {
    safeSend(ws, {
      payload: {
        totalPlayers: connectedPlayers,
        connectedPlayers: connectedPlayers,
        mode: matchmakingMode,
        state: "Waiting",
      },
      name: "StatusUpdate",
    });
  }

  function sendQueued() {
    safeSend(ws, {
      payload: {
        ticketId: ticketId,
        queuedPlayers: queuedPlayers,
        estimatedWaitSec: isStw ? autoStartSeconds : 0,
        mode: matchmakingMode,
        status: stwSession ? { missionId: stwSession.missionId, zoneName: stwSession.zoneName } : {},
        state: "Queued",
      },
      name: "StatusUpdate",
    });
  }

  function sendSessionAssignment() {
    safeSend(ws, {
      payload: {
        matchId: matchId,
        mode: matchmakingMode,
        state: "SessionAssignment",
      },
      name: "StatusUpdate",
    });
  }

  function sendJoin() {
    safeSend(ws, {
      payload: {
        matchId: matchId,
        sessionId: sessionId,
        joinDelaySec: 1,
        playlistName: isStw ? "Campaign_Default" : "Playlist_DefaultSolo",
      },
      name: "Play",
    });
  }
};

function safeSend(ws, payload) {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify(payload));
}

function normalizeIdentifier(value) {
  if (!value || typeof value !== "string") return "";
  const cleaned = value.replace(/[\[\]'"]/g, "").trim();
  if (!cleaned) return "";
  if (cleaned.includes("@")) return cleaned.split("@")[0];
  return cleaned;
}

function uniqueIdentifiers(values = []) {
  const seen = new Set();
  const output = [];
  for (const value of values) {
    const normalized = normalizeIdentifier(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
  }
  return output;
}

function ensureStwSessionContext(options, settings) {
  const accountIdentifier = normalizeIdentifier(options.accountId || "");
  const partyIdentifiers = uniqueIdentifiers(options.partyPlayerIds || []);
  const allCandidates = uniqueIdentifiers([accountIdentifier, ...partyIdentifiers]);
  const preferredAccount = persistence.findPreferredPlayableAccount();
  const leaderIdentifier = allCandidates[0] || (preferredAccount ? preferredAccount.id : "LawinServer");
  const queuedSessions = persistence.listStwMissionSessions({ status: "QUEUED", limit: 200 });
  const preferredRegion = (settings.region || "NAE").toUpperCase();

  let session = queuedSessions.find((candidate) => {
    if (!candidate || candidate.mode !== "STW") return false;
    if ((candidate.privacy || "PUBLIC").toUpperCase() !== "PUBLIC") return false;
    if ((candidate.region || "NAE").toUpperCase() !== preferredRegion) return false;
    if (Array.isArray(candidate.participants) && candidate.participants.length >= Number(candidate.maxPlayers || 4)) return false;
    return true;
  }) || null;

  if (!session) {
    session = persistence.queueStwMission(leaderIdentifier, {
      missionId: "mission_autofill",
      theaterId: "theater_stonewood",
      zoneName: "Stonewood",
      difficulty: "Normal",
      maxPlayers: settings.maxPlayers || 4,
      fillTeam: settings.fillTeam !== false,
      region: settings.region || "NAE",
      subregion: settings.subregion || "NAE"
    });
  } else {
    const leaderAlreadyInSession = Array.isArray(session.participants)
      && session.participants.some((participant) => participant.accountId === leaderIdentifier);
    if (!leaderAlreadyInSession) {
      persistence.joinStwMission(session.id, leaderIdentifier);
    }
  }

  for (const identifier of allCandidates) {
    persistence.joinStwMission(session.id, identifier);
  }

  const hydrated = persistence.getStwMissionSession(session.id) || session;
  return {
    accountIdentifier: leaderIdentifier,
    session: hydrated
  };
}
