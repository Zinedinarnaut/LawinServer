# LawinServer Control API

This server now exposes a management + player API namespace at `/lawin/api/*`.

## Data persistence

- File-backed JSON database: `database/lawin-db.json`
- Stores accounts, sessions, player progression, daily challenges, friends, parties, service states, map config, loot spawns, and custom news.
- PostgreSQL-backed snapshot store (when enabled): `lawin_json_store` table (`lawin_main_state`, `lawin_admin_auth`)
- Redis pub/sub channels (when enabled): `lawin:chat:global`, `lawin:party:events`

### Datastore environment

- `LAWIN_POSTGRES_ENABLED=1`
- `LAWIN_POSTGRES_URL=postgresql://...` (optional, defaults to local Docker setup)
- `LAWIN_REDIS_ENABLED=1`
- `LAWIN_REDIS_URL=redis://...` (optional, defaults to local Docker setup)

## Admin key (optional)

Set `LAWIN_ADMIN_KEY` in your environment for bootstrap/legacy admin access.

Admin routes support:

- `X-Admin-Token: <session-token>` (recommended)
- `X-Admin-Key: <value>` (bootstrap/legacy)

### Admin auth/session routes

- `POST /lawin/api/admin/auth/register`
- `POST /lawin/api/admin/auth/login`
- `GET /lawin/api/admin/auth/me`
- `POST /lawin/api/admin/auth/logout`

## Core endpoints

### Accounts

- `POST /lawin/api/accounts/register`
- `POST /lawin/api/accounts/login`
- `GET /lawin/api/accounts/me` (Bearer token)
- `GET /lawin/api/accounts` (admin)

### Services / status controller

- `GET /lawin/api/services/status`
- `PUT /lawin/api/services/status` (admin)

Controls:

- `lightswitch`
- `chat`
- `party`
- `matchmaking`

### Matchmaking settings (bot fill)

- `GET /lawin/api/matchmaking/settings`
- `PUT /lawin/api/matchmaking/settings` (admin)

Fields:

- `botsPerMatch` (default `30`)
- `maxPublicPlayers`
- `region`
- `subregion`

### STW progression + sessions

- `GET /lawin/api/stw/:accountId/progression`
- `POST /lawin/api/stw/:accountId/reset` (admin)
- `GET /lawin/api/stw/matchmaking/settings`
- `PUT /lawin/api/stw/matchmaking/settings` (admin)
- `GET /lawin/api/stw/economy`
- `PUT /lawin/api/stw/economy` (admin)
- `GET /lawin/api/stw/missions`
- `POST /lawin/api/stw/missions/queue`
- `GET /lawin/api/stw/missions/:sessionId`
- `POST /lawin/api/stw/missions/:sessionId/join`
- `POST /lawin/api/stw/missions/:sessionId/start`
- `POST /lawin/api/stw/missions/:sessionId/complete`

`POST /lawin/api/stw/:accountId/reset` supports:

- `preserveFounders` (default `true`)
- `clearSessions` (default `true`)
- `resetProfiles` (default `true`)
- `flushStorage` (default `true`)

This is the recommended endpoint for a "fresh STW start" while keeping Founder entitlements.

### Player progression + challenges + rewards

- `GET /lawin/api/player/:accountId`
- `GET /lawin/api/challenges/:accountId`
- `POST /lawin/api/challenges/:accountId/track`
- `POST /lawin/api/challenges/:accountId/claim/:challengeId`
- `POST /lawin/api/rewards/:accountId/grant` (admin)

Challenge rewards support XP, battle stars, and V-Bucks.

### News / MOTD

- `GET /lawin/api/news`
- `PUT /lawin/api/news/login-message` (admin)
- `POST /lawin/api/news/:channel` (admin)
- `DELETE /lawin/api/news/:channel/:id` (admin)

Channels:

- `battleroyalenews`
- `savetheworldnews`
- `motd`

### Friends / party

- `GET /lawin/api/friends/:accountId`
- `POST /lawin/api/friends/:accountId/add`
- `POST /lawin/api/friends/:accountId/remove`
- `POST /lawin/api/party/create`
- `GET /lawin/api/party/:partyId`
- `POST /lawin/api/party/:partyId/join`
- `POST /lawin/api/party/:partyId/leave`

### Chat

- `GET /lawin/api/chat/global`
- `POST /lawin/api/chat/global`
- `POST /lawin/api/chat/global/send`
- `GET /lawin/api/chat/ws-info`

Global chat websocket port defaults to `3552` (`LAWIN_CHAT_WS_PORT`).

### Map + loot control

- `GET /lawin/api/map`
- `PUT /lawin/api/map` (admin)
- `PUT /lawin/api/loot-spawns` (admin)

### Host orchestrator (Project Reboot foundation)

- `GET /lawin/api/host/settings` (admin)
- `PUT /lawin/api/host/settings` (admin)
- `GET /lawin/api/host/sessions` (admin)
- `POST /lawin/api/host/launch` (admin)
- `POST /lawin/api/host/sessions/:sessionId/stop` (admin)

Settings:

- `enabled`
- `dryRun`
- `mode` (`local_script` or `remote_http`)
- `provider` (`project_reboot`)
- `remoteBaseUrl`
- `autoLaunchBr`
- `autoLaunchStw`

Environment command templates for `local_script`:

- `LAWIN_PR_BR_CMD`
- `LAWIN_PR_STW_CMD`

Template variables supported:

- `{{mode}}`
- `{{stwSessionId}}`
- `{{missionId}}`
- `{{playlistName}}`
- `{{accountId}}`
- `{{ownerId}}`

### Migration / resets

- `POST /lawin/api/admin/migrate-legacy-accounts` (admin)
- `POST /lawin/api/admin/reset-progress` (admin)

`reset-progress` also resets shared battle pass season data and shared profile V-Bucks to zero.

## In-game per-account profiles

MCP profile traffic now uses account-scoped JSON profile stores under:

- `database/profiles/<accountId>/*.json`

This means in-game profile mutations are isolated per account instead of sharing one global profile state.
