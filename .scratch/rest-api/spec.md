# REST API Mode

Status: ready-for-agent

## Problem Statement

Users need programmatic access to their PostgreSQL databases from any plain HTTP client — scripts, CI jobs, web applications, or AI agents that do not speak MCP. Today pg-mcp only offers `stdio`, MCP Streamable HTTP (`http`) and a one-shot `cli`. The first two require an MCP client; the third spawns a process per call and has no long-running endpoint. There is no way to point an ordinary JSON-over-HTTP consumer at pg-mcp's tools, and naively exposing them over a network changes the trust boundary (the current MCP-http mode ships unauthenticated) — so this mode must ship with its own security baseline rather than inheriting it.

## Solution

Add a fourth execution mode, `--mode rest`: a standalone long-running server that exposes every registered tool over a small, stable JSON surface — generic invoke plus discovery and health endpoints. It executes exclusively through the existing transport-neutral handler registry, so Zod validation, database resolution rules (single-db optional / multi-db required / default-database fallback), read-only query enforcement, and credential redaction are inherited identically to CLI and MCP. Every protected endpoint requires Bearer-token authentication supplied via flag or environment variable; when no token is configured the server binds loopback-only by default (fail closed). Responses use the exact same JSON envelope contract as CLI mode. Transport framework for v1 is Express, matching the existing http-mode process shape; a Bun.serve alternative was evaluated and recorded in Further Notes.

## User Stories

1. As a developer, I want to start `pg-mcp --mode rest`, so that I can serve all database tools over plain HTTP without an MCP client.
2. As a developer, I want to configure the bind address and port with flags consistent with the existing http mode (`--rest-host`/`--rest-port`), so that the two long-lived server modes feel uniform.
3. As a developer, I want the main help output to document the new mode and its flags, so that discovering it requires no other documentation lookup.
4. As an AI agent, I want the printed skill document to describe the REST endpoints and their auth header, so that I can call the API from tooling that has no MCP support.
5. As an HTTP client, I want to invoke any registered tool by name with its arguments in one request body, so that I never need per-tool endpoint knowledge.
6. As an HTTP client, I want the response to be the same JSON envelope used by CLI mode (tool, durationMs, timestamp, result-or-error), so that every non-MCP transport is consumable identically.
7. As an HTTP client, I want invalid arguments rejected early with the Zod validation message inside the error envelope, so that I get actionable feedback instead of opaque failures.
8. As an HTTP client, I want unknown tool names answered distinctly from execution errors, so that I can tell typos apart from database problems.
9. As a security-conscious operator, I want every protected endpoint to reject requests without a valid Bearer token before any handler runs, so that the API cannot be probed or abused unauthenticated.
10. As a security-conscious operator, I want token comparison done in constant time, so that timing side-channels do not leak the token.
11. As a security-conscious operator, I want the token supplied only via flag or environment variable and never persisted into the config file next to connection URLs, so that the on-disk config stays shareable.
12. As a security-conscious operator, I want the server to bind loopback-only by default when no token is configured, so that an accidentally exposed port does not expose my databases on a network.
13. As a security-conscious operator, I want the read-only enforcement for query tools preserved unchanged over REST (queries run inside a READ ONLY transaction), so that accidental writes remain impossible through this surface.
14. As a developer, I want credential redaction applied identically in every transport, so that no response path ever leaks raw connection URLs.
15. As a multi-tenant user of multiple databases, I want the single-db/multi-db resolution rules identical across transports, so that behavior never drifts between CLI, MCP and REST.
16. As an operator deploying containers, I want a health endpoint returning version and configured database count without secrets, so that orchestrators can probe liveness safely.
17. As an operator, I want graceful shutdown on SIGINT/SIGTERM closing all pooled connections, so that restarts do not leak idle database connections.
18. As a configuration author, I want auto-reload to apply live config changes to the rest mode's pool exactly like other long-lived modes, so that editing the config file needs no restart.
19. As an HTTP client, I want handler failures mapped to proper status codes with message-only error bodies and no stack traces or source paths, so that errors are safe to log and show end users.
20. As an operator, I want request body size limits and per-request timeouts on query endpoints, so that an unbounded result set cannot be used as a denial-of-service vector over the network.
21. As an operator tailing logs, I want one structured line per request (method, path, status, duration) on stderr only, so that stdout stays clean and diagnostics stay simple.
22. As a developer, I want the `.env` loading behavior identical to every other mode, so that local development setup is uniform.
23. As an existing user, I want the config file schema unchanged, so that current deployments keep working without migration.
24. As an agent maintainer of this codebase, I want REST to execute through the same invocation path as CLI (shared validation + envelope logic), so there is exactly one behavioral surface to test for tool execution.
25. As an existing user, I want `stdio`, `http` and `cli` modes byte-for-byte unaffected in behavior, so that adding rest mode carries no regression risk to them.

## Implementation Decisions

- **New module, factory-shaped**: a REST app builder that receives the shared core dependencies (config manager, pool, version, optional token) and returns a ready Express application; the entry point gains one new branch mounting it under a dedicated mode. No handler changes are required — the registry's public lookup plus its Zod schemas drive everything.
- **Transport choice — Express for v1.** The existing MCP-http mode already depends on Express and needs node-style request/response objects for the SDK transport handshake, so Express stays a hard dependency regardless; choosing Bun.serve() would not shrink the dependency set and would require two server instances or manual bridging to co-exist with `/mcp`. Built-in routing was verified available on the pinned runtime class (Bun ≥1.2.3 has `routes`; local runtime 1.4.4). Decision: one framework per process for v1; revisit if Express ever leaves the codebase (see Further Notes).
- **Single invocation path**: extract the CLI runner's validation + timing + envelope construction into a shared helper consumed by both the CLI runner and the REST invoke route. This is what makes user story 24 true and keeps tool-execution behavior tested once at one seam.
- **Route surface (v1)**: generic-first. `POST /api/invoke` accepting `{tool, args}`; `GET /api/tools` returning name + description + schema-derived argument names for every registered tool (same data the CLI help already prints); `GET /healthz` returning version + database count only. Per-tool resource routes are explicitly deferred (they duplicate resolution/validation logic the registry centralizes).
- **Authentication design**: middleware runs before any protected route (health endpoint excluded): parse `Authorization: Bearer <token>`, constant-time compare against the configured value, answer 401 JSON otherwise. Token source precedence: flag > environment variable (`PG_MCP_API_TOKEN`). No token configured → bind loopback-only unless an explicit non-loopback host was requested, and print a warning to stderr.
- **Status mapping contract**: success 200 with result envelope; missing/invalid auth 401; unknown tool 404; malformed body or Zod validation failure 400; handler/runtime failure 500 — all error responses carry the same envelope shape with the message only.
- **Error handling mechanics**: rely on Express 5's verified async-rejection forwarding into a final error middleware that produces the envelope; never let raw stacks reach response bodies. (Verified against installed dependency sources: the router layer forwards rejected promises to error handlers.)
- **Guards**: JSON body size limit plus per-request timeout applied to invoke/query paths; keep stdout clean (request log line on stderr).
- **Lifecycle**: SIGINT/SIGTERM handlers call pool close-all for long-lived server modes; shared bootstrap extracted so stdio/http/rest construct the core dependency pair identically and wire auto-reload→pool reconciliation once. The existing MCP-http quirk of constructing fresh core instances per session must not be copied into rest mode.
- **Flags**: add `--rest-host`, `--rest-port`, `--api-token` to the main argument parser following the existing per-transport naming convention (`--http-*` stays untouched); update both the printed help and the agent skill document.
- **Configuration schema**: unchanged in v1. An optional persisted server block is deferred until a deployment actually needs it; token never belongs in the config file.

## Testing Decisions

Good tests assert external behavior only: given a temp config file (and, where relevant, a real database container), they assert HTTP status codes and exact body contracts — never internal wiring or mocks beyond injecting dependencies at the seams below.

- **One new seam (confirmed)**: full-app black-box over real sockets. Build the REST app from injected deps, listen on an ephemeral port, drive with the runtime's native fetch (no supertest-style dependency). Coverage: auth matrix (missing/malformed/wrong/correct token, health unauthenticated), route dispatch for invoke/tools/health, envelope shape parity with CLI, the four-way status mapping, unknown tool vs validation failure distinction, redaction assertions, and guard behavior (oversized body rejected).
- **Existing seams reused, no new ones**: pure main-args parser unit tests extended for the three new flags (prior art: args test suite); ConfigManager untouched (its suite already covers resolution + auto-reload); tool-execution behavior covered once through the shared invocation path via the existing CLI runner tests, since REST consumes the same helper.
- **Live-database integration subset** (following the existing container-based integration pattern and its DB-container utility): `pg_execute_query` returns read-only enforcement errors for write attempts; `get_url`/db-list responses are redacted; multi-db resolution rule honored — all asserted through the HTTP seam against a real PostgreSQL container.
- No behavioral tests added for stdio/http/cli beyond regression runs of their existing suites.

## Out of Scope

Co-mounting REST alongside MCP-http in one process (`--with-rest`) — deferred follow-up per decision. Per-tool resource routes. OpenAPI/Swagger generation from the registry. Rate limiting beyond body-size/timeout guards. Pagination or streaming of large result sets (changing that is cross-mode scope creep). Per-database token scoping and API-key management tools. TLS termination/mTLS/OIDC (document reverse-proxy deployment instead). SSE/WebSocket streaming and batch multi-query endpoints. Any change to the config file schema. Changes to the MCP-http per-session instance model. Wiring the currently unused idle-connection reaper (separate follow-up ticket candidate).

## Further Notes

- **Bun.serve alternative (evaluated, not chosen)**: built-in router with method objects, Web-standard request/response JSON I/O, static-response optimization, verified on local runtime 1.4.4. Loses to Express v1 only on consistency/co-mount grounds. If Express ever leaves the codebase (e.g., an SDK web-standard transport adapter appears for the MCP-http mode), rest-only mode can move to Bun.serve with its built-in router. One gotcha recorded if that happens: Bun's development mode is on by default and uncaught handler errors then return a built-in page containing source code and file paths — it must be explicitly disabled in production deployments.
- The `get_url` tool exposes host/port/database name even after password redaction; behind the D-auth baseline this is acceptable, but worth revisiting if tokens are ever shared across users (possible future per-token scope decision).
- **Guard defaults and known v1 limitation (ticket 05):** body-size limit defaults to 1 MiB (`express.json` `limit`, applied at parse time so oversized bodies answer with a mapped status before any handler runs; the parser guard sits on every route, which is harmless for GETs). Per-request timeout defaults to 30 s and applies to the invoke path only (health/discovery are fast local reads). On timeout the response is a failure envelope (message-only) but the underlying query is NOT cancelled — it keeps running until its own completion. Cancelling would require threading an abort signal through the shared invocation core into every handler's SQL call (cross-transport blast radius); deferred as a follow-up if hung queries ever become operationally significant.
- Research trail for deal-breaker/good-to-have/low-priority triage, architecture map, and risk list lives in this same feature directory history (superseded by this spec); key risks retained here: dead-code idle reaper, MCP-http per-session pool state, dev-mode error-page leak under Bun.
