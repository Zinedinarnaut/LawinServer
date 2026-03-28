# Main Case Study
## Building a Legacy Fortnite Emulator Platform Under Real-World Constraints

## TL;DR
This project started as a simple goal: run a private Fortnite stack locally on macOS and make Save the World missions playable from a clean account state.

It evolved into a multi-repo platform effort spanning:

1. Emulator backend architecture.
2. Runtime orchestration for Windows-only game binaries on Apple Silicon.
3. Account/auth and progression persistence.
4. Matchmaking, service status, chat/social, and operator controls.
5. Dedicated-host groundwork for STW and BR.

The outcome was not "perfect STW missions on day one." The real outcome was a hard-earned, deeply practical backend foundation built through iterative failure, explicit pivots, and aggressive debugging across protocol-sensitive legacy clients.

This document is intentionally candid: what worked, what broke, what we tried, what we changed, and what we learned.

## Project Context
Date context: the intensive stabilization run documented here was executed on March 28, 2026.

Environment constraints:

1. Host machine: MacBook Pro (Apple Silicon).
2. Client target: old Windows Fortnite builds.
3. Compatibility stack: Whisky/Vector/Game Porting Toolkit style paths.
4. Backends in play: LawinServer-derived API stack, Reboot-Launcher auth backend, Project Reboot runtime.

Core product goal:

1. Registered account login.
2. Reset progression behavior (especially STW) with controlled exceptions (founder entitlements).
3. Mission queue to mission runtime path for STW.
4. Operator control through APIs and web tooling.

## Why This Case Study Exists
Most engineering writeups only show the polished ending. This one captures the real sequence:

1. Injection attempts that froze the client.
2. Version mismatch traps between client build and backend assumptions.
3. "No matches available" loops caused by stubbed matchmaking paths.
4. Account identity drift where placeholders leaked into live sessions.
5. Profile reset behavior being undone by fallback persistence paths.
6. Cross-repo architecture drift between game runtime and backend control plane.

The value here is in the decisions and tradeoffs, not just the feature list.

## Phase 0: Baseline and First Failure Modes
### Initial objective
Get legacy Fortnite running and connect it to a private backend quickly.

### Immediate friction
1. Legacy Fortnite client binaries were Windows-only.
2. Runtime behavior under compatibility layers was unstable.
3. Existing emulator defaults were BR-centric in many places while the target use case was STW mission flow.

### First visible symptoms
1. Client freeze shortly after injection.
2. Matchmaking UI stuck at "Waiting for server" or "No matches available."
3. Chat status showing unavailable.
4. Storefront/detail mismatch behavior (BR item shell opening STW-like detail payloads).

## Phase 1: Version and Runtime Iteration
We tested multiple client versions and launch paths.

### What we tried
1. 1.10 flow under compatibility tooling.
2. 3.1.1 path.
3. 3.1 path.
4. Repeated inject/restart cycles with clean process kills.

### What kept breaking
1. Freeze patterns tied to injection/runtime behavior.
2. Version expectation drift between frontend strings and backend behavior.
3. Queue handoff to live session failing despite frontend progression.

### Key lesson
A green frontend state is not proof of real server readiness. For legacy clients, many screens can appear healthy while mission-runtime handoff is still broken.

## Phase 2: Strategic Pivot
At this point, the right move was to stop chasing only client-side launch behavior and build a reliable backend control plane.

We shifted from "patch until it works" to:

1. Make identity and persistence deterministic.
2. Make service state explicit and controllable.
3. Make matchmaking/session lifecycle observable and API-driven.
4. Add host orchestration hooks instead of relying on implicit injection behavior.

This pivot changed the project from a fragile launcher experiment to an extensible backend platform.

## Phase 3: Backend Foundation Buildout (LawinServer Fork)
This became the largest body of work.

### Major architecture additions
1. `structure/persistence.js`
2. `structure/datastores.js`
3. `structure/profile-store.js`
4. `structure/account-resolver.js`
5. `structure/admin-auth.js`
6. `structure/control.js`
7. `structure/globalchat.js`
8. `structure/host-orchestrator.js`

### Why these mattered
1. Account/session identity moved from implicit file behavior to explicit entities.
2. Service health became runtime-configurable (`lightswitch`, `chat`, `party`, `matchmaking`).
3. STW queue/session/host abstractions were formalized.
4. Admin/operator capabilities became first-class APIs.
5. Optional Postgres + Redis integration provided a growth path beyond local JSON-only state.

### Operational upgrades
1. Datastore compose setup.
2. Environment templates.
3. macOS helper scripts for launch, hosts, certs, and process control.
4. Control API documentation for repeatable operations.

## Phase 4: Reboot-Launcher STW Matchmaking Wiring
A dedicated STW session backend module was introduced and wired into route + websocket flows.

### Added/rewired
1. STW session model and mission seed extraction.
2. STW-aware ticket generation (`/matchmaking/stw` routing).
3. `findPlayer` and `matchMakingRequest` from stub returns to session-backed payloads.
4. Session lookup and join endpoints mapped to STW mode behavior.
5. Websocket matchmaking payload flow adjusted to return stable STW session IDs.

### Concrete result
The backend started returning real STW session objects instead of empty arrays for critical matchmaking calls.

### Remaining gap
Session creation and queue state improved, but mission-runtime acceptance remained sensitive and not yet fully deterministic for all STW mission transitions.

## Phase 5: Project Reboot Runtime Hardening
To reduce launcher fragility and prepare dedicated host behavior, runtime profile and headless boot support were added in the runtime repo.

### Shipped in runtime layer
1. Runtime boot config module.
2. Profile-based mode selection (`br`, `stw`, etc.).
3. Headless-safe startup gating.
4. Documentation and launch script for host mode.

### Why this mattered
It created a path to dedicated process semantics instead of treating everything as a GUI+inject lifecycle.

## Critical Struggles and How We Responded
### 1) Injection freeze loop
Problem:
Client repeatedly froze after injection under macOS compatibility setup.

Response:
1. Multiple version swaps.
2. Repeated full process cleanup and relaunch.
3. Shift toward backend+runtime architecture instead of only injector troubleshooting.

Lesson:
If launch transport is unstable, investing early in deterministic backend contracts preserves progress.

### 2) "No matches available" even after login/queue
Problem:
Frontend reached queue states but mission handoff failed.

Response:
1. Replaced stub matchmaking routes with STW session-backed responses.
2. Added mode-aware websocket matchmaking pathing.
3. Introduced host orchestration integration points.

Lesson:
Queue UI states are necessary but not sufficient; the handoff contract must be explicit and traceable.

### 3) Account identity fallback contamination
Problem:
Placeholder identity paths could override expected registered account behavior.

Response:
1. Central account resolver.
2. Registered-only auth mode controls.
3. Primary-account and fallback logic made explicit rather than accidental.

Lesson:
Identity must be a cross-cutting concern with one resolution policy, not scattered route-level assumptions.

### 4) STW reset rollback behavior
Problem:
Accounts appeared reset, then old progression resurfaced.

Response:
1. Added profile-store reset semantics.
2. Added founder-preservation logic boundaries.
3. Added API-level reset controls with explicit flags.

Lesson:
Reset workflows need strong source-of-truth rules and anti-regression checks across all write paths.

### 5) Chat and social inconsistency
Problem:
Global chat connect state and social behavior were not consistently aligned with backend status.

Response:
1. Service-status controls.
2. Dedicated global chat router.
3. XMPP/matchmaking websocket path separation.

Lesson:
Transport and feature flags must be coordinated; mixed socket responsibilities create silent failures.

## Architectural Decisions That Changed the Trajectory
1. Decoupling control plane from runtime execution.
2. Treating STW mission queue/session lifecycle as real domain objects.
3. Moving from ad-hoc profile mutation to explicit persistence services.
4. Adding operator/admin APIs early to make debugging and resets cheap.
5. Writing runbooks/scripts to remove local setup noise from each test iteration.

## What We Shipped (High Confidence)
1. Account and session persistence backbone.
2. Registered-account-capable auth model with controlled compatibility behavior.
3. Control API for accounts, service state, STW reset/economy/missions, news, rewards.
4. Datastore integration options (Postgres/Redis).
5. STW session scaffolding and matchmaking route rewiring in backend layers.
6. Runtime profile/headless host groundwork in Project Reboot.
7. Portfolio-quality documentation and repo hygiene for long-term maintainability.

## What Was Still Not Fully Solved
1. End-to-end STW mission reliability for all queue-to-runtime transitions in local macOS compatibility conditions.
2. Deterministic mission host handshake under every tested version/runtime combination.
3. Complete elimination of edge-case identity fallback in all legacy call variants.

This is important: unresolved items were not hidden. They were isolated and converted into explicit next-step engineering tasks.

## Brutally Honest Postmortem
What went right:

1. We stopped pretending this was a one-file fix.
2. We invested in architecture while debugging, so failed runs still produced reusable progress.
3. We moved from emotional thrash to diagnosable subsystems.
4. We preserved momentum across three repos and multiple pivots.

What went wrong:

1. Too much early time was spent trying to brute-force unstable launch/runtime behavior.
2. Version/client/runtime assumptions changed faster than route-level patches could keep up.
3. Some local live profile artifacts polluted tests before stronger reset boundaries were established.

What I would do first on a clean restart:

1. Define a strict mission lifecycle contract before any new client tests.
2. Instrument all queue/session/host transitions with structured events.
3. Enforce registered-only account mode from day one.
4. Add reproducible integration tests for `queue -> session -> join -> start` before gameplay tuning.

## Repository-Level Deliverables
### LawinServer (platform foundation)
1. Persistence, auth resolver, admin auth, control API, datastore layer, profile-store, global chat, host orchestrator.
2. Updated startup, social/service flows, and route integrations.
3. Ops docs and scripts.
4. Main case-study artifact.

### Reboot-Launcher (STW backend wiring)
1. STW session backend module.
2. Matchmaking route rewiring for STW flows.
3. Matchmaker websocket mode handling improvements.
4. XMPP socket routing hardening.

### Project-Reboot-3.0 (runtime groundwork)
1. Runtime boot config module.
2. Headless/dedicated mode path.
3. Runtime profile docs and launch script.

## Why This Is Portfolio-Worthy
This project demonstrates practical engineering under hostile constraints:

1. Multi-repo systems integration.
2. Legacy protocol compatibility work.
3. Backend architecture refactoring while product pressure is high.
4. Honest failure analysis and iterative recovery.
5. Turning unstable local experimentation into structured platform capabilities.

It is not a "perfect success" story. It is a high-signal engineering story: making meaningful technical progress in a messy, real environment.

## Final Reflection
The biggest win was not one endpoint, one script, or one branch merge.

The biggest win was converting a chaotic emulator setup into a platform with real boundaries:

1. Identity boundaries.
2. Persistence boundaries.
3. Control-plane boundaries.
4. Runtime orchestration boundaries.

Even with unresolved STW mission runtime edge cases, the work shifted the project from brittle trial-and-error toward a system that can be reasoned about, tested, and improved deliberately.
