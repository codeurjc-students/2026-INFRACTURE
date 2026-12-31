# Changelog

This file summarizes the notable changes in each Infracture Local version for the people who use it, install it or consume its API.

The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). The criteria for deciding and writing each entry are in [Seguimiento](docs/tracking.md#changelog-y-notas-de-versión).

## [Unreleased]

### Added

- Standard SMTP email with a local Mailpit inbox on `127.0.0.1:8025` (`INFRACTURE_MAIL_UI_PORT`) and real provider configuration (`INFRACTURE_MAIL_*`), delivering password-change security warnings (`PUT /api/v1/users/me/password`) and 6-digit email verification codes. By default, messages stay inside Mailpit and never reach real inboxes.
- Email verification with 6-digit single-use codes (`/account/verify-email`, `/account/settings` and `/api/v1/users/me/email-verification/*`), auto-sent on sign-up with a postpone option, rate limits and temporary lockout after repeated failures. Existing 0.1, administrator and example accounts are marked verified automatically.
- Password recovery with 6-digit single-use codes for verified active accounts (`/forgot-password`, linked from `/login`, and `/api/v1/auth/password-recovery/*`), with uniform anti-enumeration responses, full session revocation and a security email notice; accounts with an unverified email are warned that recovery requires verification. See [`docs/api`](docs/api).
- Project stars on other accounts' public projects (`/discover/{id}`, `/api/v1/projects/{id}/star`), cumulative star-history chart with accessible table (`/api/v1/public/projects/{id}/star-history`), **Trending** (30-day) in `/discover`, **Most stars** in `/discover` and `/users/{username}`, and private **Starred projects** in `/account`. Stars and history stay hidden while a project is private or an account is deactivated; see [`docs/api`](docs/api).
- Scenario duplication and cloning (`POST /api/v1/projects/{projectId}/scenarios/{id}/clone`, **Duplicate** in own projects and editor, **Clone** in `/discover/{projectId}` and `/discover/{projectId}/scenarios/{scenarioId}`), creating an independent copy in an existing project (warning when public) or a new private project, excluding executions and stars and rejecting disabled templates (`409`); see [`docs/api`](docs/api).
- Profile following (`/users/{username}`, `GET`/`PUT`/`DELETE /api/v1/users/{username}/follow`), dedicated `/users/{username}/followers` and `/following` pages (private by default, configurable in `/account/settings`), and an authenticated **Following** filter in Discover `Search` (`GET /api/v1/public/projects?following=true`); see [`docs/api`](docs/api).
- Controlled component faults in **Live** (`POST /api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/faults` and `…/faults/{faultId}/end`) to stop abruptly and start any of the six component types while keeping the experiment alive, with a 60-second recovery window and read-only fault history in **Runs**; see [`docs/api`](docs/api).

### Changed

- **Live** and **Runs** now show a run on one screen: the working design fills the page with each component's status, CPU and memory, and one chart draws any figure. Choosing a component shows everything it measured, also at zero, and its settings.
- **Live** always shows the present, and its **Stop** is now **Stop run**. Finished runs split into **Replay**, with **Watch the failure** at real speed, and **Report**, with its conclusions and every measure, setting, limit and last answer.
- Sessions now survive backend restarts and upgrades via a persistent signing key (`INFRACTURE_JWT_SIGNING_KEY_FILE`, stored in `infracture-security-data`); deleting the key and restarting signs everyone out. Raw Compose installs must update their Compose file to mount the new volume or the backend refuses to start.
- Changing an account email now requires confirming a 6-digit code sent to the new address at `/account/confirm-email-change` (`/api/v1/users/me/email-change/*`), replaces direct `PUT /api/v1/users/me/email`, and sends a masked security warning to the previous address; see `docs/api`.
- New Infracture logo across the app and the landing page, now also shown as the browser tab icon.
- Faster page loads and smoother interaction across `/discover/{id}`, the scenario canvas and run views through 31–42% smaller JavaScript bundles, HTTP compression and HTTP/2 on the server, and memoized canvas/dashboard rendering.
- **Run**, **Stop**, **Retry cleanup** and deletions now start at once instead of waiting up to 2 seconds. An idle installation no longer queries the database every few seconds.
- Runs with connections or load now send that traffic through a connection proxy, so the first one downloads one more image (`ghcr.io/shopify/toxiproxy`) and `ghcr.io` must be reachable. If a backend dies mid-request, its Load Balancer may repeat a write on another one.
- PostgreSQL and RabbitMQ data now stays on disk until the run ends so it survives container restarts, while Redis still returns empty. API clients must read `plan.nodes[*].container.storage` as `{path, kind}` objects instead of strings (see [`docs/api`](docs/api)).

### Fixed

- A Load Balancer now counts the requests it rejects itself when no backend is left, so its failures match those of the load. Earlier runs keep counting only the errors of its services.
- Totals in **Live** and **Runs** keep what a component had counted before its container restarted, instead of starting again from zero.
- **Live** execution views now receive phase changes and events immediately over Server-Sent Events (`GET /api/v1/projects/{projectId}/scenarios/{scenarioId}/executions/{executionId}/events`) instead of polling every 2 seconds, while reading incremental metrics every 5 seconds and fetching logs only when opened.
- Open run views no longer miss an event when **Stop** arrives while logs are being saved. The event stream of a finished run with nothing left to send now ends with a `reset` carrying its final state, so clients stop reconnecting.

### Security

- Update runtime and container dependencies (Spring Boot, Bouncy Castle, React Router, HAProxy, Node.js) to patch disclosed security vulnerabilities; local development now requires Node.js `24.24.0`.

## [0.1.0] - 2026-12-23

### Added

- Landing page at `/` in a dark theme with an interactive example scenario, the six component types and a fault comparison. It links to sign-up and `/discover`, or to `/projects` when signed in.
- Public discovery at `/discover` and `/discover/{id}` with two views: designs one at a time or a searchable, sortable list (`recent`, `name`, `load`). Text and component filters inspect every scenario of a project and draw the matching one.
- Read-only public graphs at `/discover/{projectId}/scenarios/{scenarioId}` and public profiles at `/users/{username}` showing display name, bio, avatar, pinned projects, UTC public activity map and published projects without exposing private data.
- User accounts at `/register` and `/login` with live field validation, auto sign-in on registration and 7-day auto-renewed cookie sessions (`HttpOnly`, `Secure` over HTTPS). Restarting the backend ends active sessions.
- Account profile at `/account` (display name, username, bio, cropped PNG/JPEG/WebP avatar, up to three pinned public projects and a daily activity map) and settings at `/account/settings` for email, password, sign-out and account deletion.
- Projects at `/projects` (private by default) ordered by last use, searchable by project or scenario and previewed as isometric scenario buildings. Owners publish or withdraw projects voluntarily (`PUT /api/v1/projects/{id}/visibility`).
- Automatic SVG project covers regenerated from the representative scenario on save, switchable via `PUT /api/v1/projects/{id}/cover-scenario`, with fallback to the Infracture logo when empty.
- Scenarios inside each project with editable name, description, component overview, recent run outcomes and quick switching from the canvas. Deleting projects, scenarios or accounts stops active runs first and removes owned history and covers.
- Full-width **Design** canvas supporting up to 50 draft components as isometric machines, typed directed connections, a minimap with board limits, per-account local drafts and whole-scenario saves with multi-tab conflict detection.
- Six controlled component types and ten runnable profiles: `HTTP Service` (`STATELESS`, `DATABASE_CRUD`, `CACHE_ASIDE`, `QUEUE_PRODUCER`, `DOWNSTREAM_HTTP`), `Load Balancer` (`ROUND_ROBIN`, `LEAST_CONNECTIONS`), `Worker` (`CONSUMER`), `PostgreSQL`, `Redis` and `RabbitMQ`.
- Configurable `HTTP Service` behavior (response delay, jitter, 1–20 concurrency cap with `503` rejection and deterministic error rate), seeded temporary PostgreSQL, cache-aside Redis, confirmed RabbitMQ publishing and acyclic downstream HTTP chains.
- `Worker` consumers with manual ACK, bounded retries, dead-letter routing (`infracture.tasks.failed`) and optional result storage in PostgreSQL or Redis, plus HAProxy `Load Balancer` with active `/health` checks across 1–10 HTTP backends.
- Reproducible HTTP load (`CONSTANT_HTTP`, `REPEATED_READ`, `WEIGHTED_CRUD`, `TASK_PRODUCER`) placed and connected on the canvas like a component (`workload.position`). Grafana k6 starts after service health and stops before container teardown.
- Live validation and issues panel separating blocking errors (missing ports, cycles, disabled templates, 12-component execution quota via `INFRACTURE_EXECUTION_MAX_COMPONENTS`) from non-blocking warnings (`NO_CONSUMER`, `SINGLE_BACKEND`).
- Isolated Docker execution per scenario (`Run` and `Stop`, one active run per installation) with a 30-minute server time limit (`INFRACTURE_EXECUTION_MAX_DURATION`), cleanup retries (`Retry cleanup`) and non-resuming `INTERRUPTED` recovery after backend restarts.
- **Live** view during active runs showing connection traffic, a chart, a table of 5-second CPU, memory and Prometheus metrics (per-backend breakdown on Load Balancers), **What happened** events/logs via SSE with secret redaction, and `Stop`.
- **Runs** view per scenario for finished executions with automated findings, frozen design totals, 1×–60× video-like playback, jump to failure, paginated history with failed-only filter and configurable retention (`INFRACTURE_EXECUTION_RETENTION_*`, 7d logs / 30d events and metrics).
- Administrator panels at `/admin/accounts` (display-name edit, avatar removal, reversible deactivation, deletion protecting the sole admin), `/admin/projects` (read-only inspection, unpublish, delete) and `/admin/catalogue` (rename and disable/re-enable the six system templates).
- Full-page `404`, `403` and `500` error views, responsive navigation across desktop and mobile, keyboard support in the scenario inspector and `application/problem+json` error responses on `/error` and `/api/v1`.
- Versioned REST API under `/api/v1` (76 endpoints across 18 controllers) with CSRF protection (`GET /api/v1/auth/csrf`, `X-XSRF-TOKEN`), OpenAPI contract and Postman collection in [`docs/api`](docs/api).
- Optional example data (`marta@example.com`, `iker@example.com`, 16 projects, 26 scenarios) controlled via `INFRACTURE_EXAMPLES=load|off|remove` and `INFRACTURE_EXAMPLES_PASSWORD` without duplicating or overwriting changes across restarts.
- Combined HTTPS distribution via Docker Compose OCI (`oci://docker.io/pruizz/infracture-compose:*`) serving the SPA and API on `https://localhost/` with PostgreSQL, RustFS S3 storage, automatic or custom local TLS and a restricted Docker proxy; see [Ejecución](docs/installation-and-usage.md).
- First-start single administrator setup via `INFRACTURE_ADMIN_*` variables (no hardcoded default password), local container mode (`docker compose --profile app up -d --wait --build`) and local development launcher (`scripts/start-dev.sh`); see the [development guide](docs/development-guide.md).

[Unreleased]: https://github.com/codeurjc-students/2026-INFRACTURE/compare/0.1...HEAD
[0.1.0]: https://github.com/codeurjc-students/2026-INFRACTURE/releases/tag/0.1
