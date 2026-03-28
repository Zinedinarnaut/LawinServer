# Project Reboot Dedicated Host Plan (BR + STW)

This document defines the migration from ad-hoc GUI/DLL launching to a dedicated host model.

## Target architecture

- `LawinServer`: account/auth/profile/session/matchmaking APIs
- `Host Orchestrator` (`/lawin/api/host/*`): launch/track/stop host sessions
- `Project Reboot Host Relay` (`scripts/project_reboot_host_relay.js`): remote launch endpoint on Linux/Windows host
- `Project Reboot runtime`: actual game-server process

## Phases

1. Foundation (done)
- Host settings and host session tracking persisted in `database/lawin-db.json`
- Host launch/stop API endpoints added under `/lawin/api/host/*`
- STW matchmaker auto-creates host session records when STW starts (honors `autoLaunchStw`)
- STW account reset endpoint supports founder-preserving reset

2. Dedicated host bootstrap
- Deploy `project_reboot_host_relay.js` on remote host (Contabo)
- Set command templates for BR and STW launch
- Configure LawinServer host orchestrator to `remote_http` mode

3. Session lifecycle hardening
- Handle callback/reporting from relay (started, failed, exited)
- Add heartbeats and watchdog restart policy
- Add host pool/port allocator

4. Gameplay integration
- BR and STW launch payloads include map/playlist/mission metadata
- Match complete webhook updates player stats/rewards/challenges automatically

## Relay setup example (remote server)

```bash
cd /opt/lawin/LawinServer
npm install

export PR_RELAY_PORT=4567
export PR_RELAY_BIND=0.0.0.0
export PR_RELAY_API_KEY='change-me'
export PR_RELAY_HOST_ADDRESS='YOUR_HOST_IP'
export PR_RELAY_HOST_PORT=7777

# Command templates:
export PR_RELAY_BR_CMD='/opt/project-reboot/start_br.sh --session {{sessionId}} --playlist {{playlistName}}'
export PR_RELAY_STW_CMD='/opt/project-reboot/start_stw.sh --session {{sessionId}} --mission {{missionId}}'

node scripts/project_reboot_host_relay.js
```

## LawinServer host orchestrator config example

```bash
curl -X PUT http://127.0.0.1:3551/lawin/api/host/settings \
  -H 'x-admin-key: lawin-local-admin-key' \
  -H 'Content-Type: application/json' \
  -d '{
    "enabled": true,
    "dryRun": false,
    "mode": "remote_http",
    "provider": "project_reboot",
    "remoteBaseUrl": "http://YOUR_HOST_IP:4567",
    "autoLaunchBr": false,
    "autoLaunchStw": true
  }'
```

Optional API key for remote mode:

```bash
export LAWIN_PR_REMOTE_API_KEY='change-me'
```

