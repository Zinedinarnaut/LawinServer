# Main Case Study
## Building a Cross-Version Fortnite Emulator Platform on macOS

## Summary
This case study covers a full-stack emulator engineering effort focused on three goals:

1. Build a real account and persistence foundation (instead of hardcoded local profiles).
2. Improve live-service parity for legacy clients (service status, chat, item shop, auth flow).
3. Lay dedicated-host groundwork for Save the World and Battle Royale match routing.

The project was executed on macOS (Apple Silicon), while targeting legacy Windows Fortnite clients via compatibility layers and custom backend routing.

## Problem Statement
Out-of-the-box emulator stacks were limited by:

1. File-only profile state and weak account boundaries.
2. Fragile auth behavior that silently fell back to placeholder identities.
3. Incomplete service orchestration (chat/party/matchmaking health was mostly static).
4. Matchmaker stubs that did not consistently produce stable mission sessions.
5. Poor operational ergonomics for running local environments repeatedly.

From a product perspective, this blocked reliable "start fresh and play" experiences, especially for STW progression and mission entry flow.

## Objectives
Primary objectives:

1. Move from ad-hoc profile writes to structured persistence with explicit account/session entities.
2. Enforce registered-account auth flows while keeping controlled compatibility fallbacks.
3. Add an operator-facing control surface for account, service, mission, and economy management.
4. Improve matchmaking/session behavior enough to support dedicated-host style architecture.
5. Improve developer operations (local bootstrap, datastores, scripts, runbooks).

Secondary objectives:

1. Stabilize chat connectivity paths.
2. Improve item shop behavior for legacy storefront rendering.
3. Add project documentation suitable for future collaborators.

## Architecture Changes
The biggest shift was moving from a monolithic route file mindset to domain modules with clear ownership.

### New Core Modules
1. `structure/persistence.js`
- Central data layer for accounts, sessions, service status, player progression, STW sessions, host sessions, challenges, rewards, and news.
- Defines canonical state shape and helper APIs for writes/reads.
- Supports file store baseline with optional datastore synchronization.

2. `structure/datastores.js`
- Optional PostgreSQL and Redis integration.
- JSON store synchronization for main state and admin-auth state.
- Queue-based save scheduling to avoid write storms.
- Pub/sub hooks for real-time propagation scenarios.

3. `structure/profile-store.js`
- Handles profile templates and account-scoped profile isolation.
- Adds fresh-profile sanitization paths and STW reset logic while preserving founder-specific data when required.

4. `structure/account-resolver.js`
- Central account resolution from bearer token, request payloads, headers, and route patterns.
- Supports registered-only auth mode and controlled fallback behavior.

5. `structure/admin-auth.js`
- Admin user registration/login/session model.
- Password hashing and session TTL controls.
- Bootstrap-key path for first-run setup.

6. `structure/control.js`
- Control-plane API surface under `/lawin/api/*`.
- Includes account auth APIs, service toggles, STW progression reset, challenge and reward admin hooks, news management, and more.

7. `structure/globalchat.js`
- Dedicated chat websocket server flow for global chat pathing and future extensibility.

8. `structure/host-orchestrator.js`
- Dedicated-host orchestration abstraction.
- Supports dry-run and launch-mode hooks to route mission lifecycle into host process management.

### Existing Modules Refactored
1. `structure/user.js`
- Auth/token/account endpoints reworked for account-backed flow.
- Registered-only mode support.
- SDK patching for local routing and XMPP/chat wiring.

2. `structure/matchmaking.js`
- STW-aware mission session queue/join/start behavior.
- Host orchestration hooks for mission starts.
- Dynamic mode detection and session payload generation.

3. `structure/matchmaker.js`
- Websocket queue/status/play flow improved for mode-aware payloads.

4. `structure/xmpp.js`
- Matchmaking websocket path parsing hardened.
- Better isolation between XMPP traffic and matchmaking sockets.

5. `index.js`
- Startup sequence now initializes datastores, persistence, and admin auth before serving.
- CORS and verbose request timing support added for debugging integrations.

## Data Model Strategy
The model centered around stable identity and explicit domain boundaries:

1. `accounts`: identity + credentials + display metadata.
2. `sessions`: bearer token lifecycle and expiration.
3. `serviceStatus`: operational control for lightswitch/chat/party/matchmaking.
4. `playerData`: progression, currencies, challenge state.
5. `stwSessions`: mission queue/session state.
6. `hostSessions`: dedicated-host launch lifecycle.
7. `news`: battle royale + stw + motd channels.
8. `chat`: persisted chat context with bounded history.

This made debugging and operator tooling far easier than mutating profile files directly during request handling.

## STW and Matchmaking Work
A major focus was unblocking mission lifecycle routing:

1. Session creation from account context.
2. Session join/start transitions.
3. Host launch integration points.
4. Mode-sensitive payload shaping for legacy client expectations.

This was intentionally designed as a dedicated-host-compatible foundation:

1. Backend remains control-plane source of truth.
2. Host process acts as execution-plane runtime.
3. Session IDs bridge queue events to mission runtime.

## Service Status Controller
A centralized service status model was introduced to let operators toggle behavior without patching code:

1. `lightswitch`
2. `chat`
3. `party`
4. `matchmaking`

Use cases:

1. Controlled maintenance windows.
2. Isolated subsystem testing.
3. Regression triage without total downtime.

## Chat and Social Foundations
Friend/party/chat routes were refactored to align with account-scoped identity:

1. Consistent account IDs across auth and social APIs.
2. Better separation of global chat transport.
3. Reduced risk of random identity fallback bleeding into social state.

## Item Shop and Frontend Stability
Legacy item shop behavior was improved with safer catalog generation and storefront fallback logic, especially for versions that render placeholders aggressively when daily/weekly content is empty.

Result:

1. Better client stability in store screens.
2. Reduced malformed item-detail views.
3. Improved testing confidence for purchase code paths.

## Local Ops and Developer Experience
To make repeated test cycles sustainable, the project added:

1. Datastore compose stack (`docker-compose.datastores.yml`).
2. Env templates (`.env.datastores.example`).
3. macOS scripts for hosts, proxy, certs, and launch flows.
4. Control API docs and runbooks.

This significantly lowered setup friction and made onboarding less fragile.

## Security and Access Notes
Improvements made:

1. Password-hash based admin auth.
2. Session-based admin token flow.
3. Optional bootstrap key for first user setup.
4. Explicit account registration and login APIs.

Remaining hardening recommendations:

1. Rotate bootstrap/admin credentials outside repo.
2. Add rate limits for auth endpoints.
3. Add audit events for privileged actions.
4. Add scoped roles (viewer/operator/admin).

## Tradeoffs and Constraints
Key constraints:

1. Legacy clients have inconsistent expectations by version.
2. Emulator behavior is often discovered empirically.
3. Local macOS compatibility layers introduce launch variability.
4. STW mission runtime coupling remains sensitive.

Design tradeoffs:

1. Keep compatibility fallbacks for selected legacy routes while enforcing registered-account mode where possible.
2. Use JSON-state store as immediate source of truth with optional SQL sync for durability and future analytics.
3. Prioritize deterministic backend control over perfect one-pass gameplay parity.

## Outcomes
What this work delivered:

1. A real account + session + persistence backbone.
2. A control API suitable for admin panel and automation use.
3. Mode-aware matchmaking/session scaffolding with dedicated-host integration points.
4. Better local operations and clearer runbooks.
5. A cleaner architecture for incremental feature growth.

What remains for full production-grade STW mission reliability:

1. Tighter host/runtime handshake contract.
2. Deterministic mission transition telemetry.
3. More robust matchmaking-host reconciliation on failure paths.
4. End-to-end mission completion write-back verification at scale.

## What I Would Build Next
1. Event-sourced mission lifecycle logs (`queued -> assigned -> launched -> joined -> completed`).
2. Typed API contracts (OpenAPI + generated client).
3. Replayable integration tests for auth + matchmaking + mission transition.
4. Redis-backed cross-process party/chat state fanout.
5. Dedicated admin UI with role-scoped controls.

## Portfolio Value
This project demonstrates:

1. Systems thinking across backend architecture, runtime integration, and operator tooling.
2. Ability to stabilize a legacy/protocol-sensitive environment under real constraints.
3. Practical full-stack ownership: APIs, persistence, orchestration, docs, and developer experience.
4. Product judgment: choosing foundations that unlock future features instead of stacking brittle patches.

## Repository Map (Key Files)
1. `index.js`
2. `structure/control.js`
3. `structure/persistence.js`
4. `structure/profile-store.js`
5. `structure/account-resolver.js`
6. `structure/admin-auth.js`
7. `structure/datastores.js`
8. `structure/matchmaking.js`
9. `structure/matchmaker.js`
10. `structure/xmpp.js`
11. `structure/host-orchestrator.js`
12. `CONTROL_API.md`

## Closing
The most important outcome was not a single endpoint or script; it was replacing a fragile emulator setup with a coherent backend foundation that can evolve. Even where client/runtime constraints remain, the platform now has the architecture needed to iterate with confidence.
