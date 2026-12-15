# Handoff: REST API Mode — Frontier Ticket 03 Resolved (`--mode rest` tracer bullet)

Date: 2026-12-03 · Project: `/home/igor/ssd/projects/bun/pg-mcp`

This session picked up from `handoff/2026-12-03-15-48-08-rest-api-frontier-tickets-01-02.md`. Tickets 01 & 02 were already resolved; this session claimed and implemented ticket **03** test-first, resolving it. No spec or ticket-breakdown changes.

## What was done this session

| Ticket | Result | New code | New tests |
|---|---|---|---|
| 03 rest-tracer-invoke-auth | **resolved** | `src/rest.ts` (`createRestApp`, `safeTokenMatch`, `resolveBindHost`) + one rest branch in `src/index.ts`; three new flags in `src/args.ts`; main help updated | `tests/rest.test.ts` (black-box seam over real sockets via native fetch), plus pure unit coverage of the helpers; `tests/args.test.ts` extended for the three flags |

Key seams introduced / reused:

- **Single execution surface preserved.** The invoke route delegates *all* tool execution to `invokeTool` — config access, db resolution, Zod validation, read-only enforcement and credential redaction are inherited identically to CLI/MCP. Nothing re-implemented at the transport layer (credential-leak risk).
- **Transport-neutral status mapping.** New exported `classifyEnvelope(env)` in `src/invoke.ts` maps an envelope to `ok`/`not-found`/`bad-request`/`failure`; REST turns that into `200/404/400/500`. Keeping classification next to where the error strings are produced is deliberate — a message change forces a review of the mapping. This keeps `invokeTool`'s return shape untouched so CLI output stays byte-for-byte identical.
- **Auth gate runs before any handler.** Bearer parsing + constant-time compare (`safeTokenMatch`: SHA-256 both sides then `timingSafeEqual`, which also makes differing-length tokens safe) sit on the route middleware chain ahead of the handler; missing/malformed/wrong ⇒ 401 JSON body. When no token is configured the gate passes through and the server instead binds loopback-only (`resolveBindHost`, fail closed) with a stderr warning.
- **Lifecycle** rides ticket-02's bootstrap: rest uses one long-lived core (`buildCore`) + `installGracefulShutdown`, never the MCP-http per-session pool quirk.

## Where things stand

Full suite green after this work: **118 pass / 0 fail**, including live-container integration tests. `bun run build` succeeds; `tsc --noEmit` clean. CLI/MCP modes unaffected (regression suites pass).

Dependency graph — remaining frontier and downstream work:

```
04 discovery-health-endpoints    ← NOW FRONTIER (was blocked by 03): GET /api/tools + GET /healthz
05 network-guards-logging        ← blocked by 03: body-size/timeout guards, per-request stderr log line (stdout stays clean)
06 live-db-integration-http-seam ← blocked by 03: real-signal e2e proofs over the HTTP seam (also carries ticket 02's end-to-end proof)
07 help-skill-readme-docs        ← closer, blocked by 03+04+05
```

Note for 04: `/healthz` must return version + configured-database count only (no secrets), and it is **excluded from Bearer auth** per spec. The app builder already accepts an optional token gate on protected routes; add a public health route alongside it.

## Suggested next actions for a fresh agent

1. Claim `.scratch/rest-api/issues/04-discovery-health-endpoints.md` (`Status: claimed`) and implement test-first against the same black-box seam in `tests/rest.test.ts`: `GET /api/tools` (name + description + schema-derived arg names — same data CLI help prints via the registry) and `GET /healthz` (version + db count, unauthenticated). Both execute through the shared core; no new execution path.
2. Keep the app builder thin — discovery reads the handler registry's public lookup; do not duplicate resolution logic.
3. After each subsequent ticket lands, re-run the full suite; the spec's Testing Decisions name the exact seams and prior-art files.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Primary mode for tickets 04–06, red-green-refactor against the existing bun:test suites |
| `clean-code-principles` | During 04 — keep the app builder delegating all execution/discovery to the shared core & registry |
| `diagnosing-bugs` | If live-DB proofs fail unexpectedly in 06 (connection lifecycle / READ ONLY behavior) |
| `code-review` | Before resolving any remaining high-risk slice and again at 07 close-out |
| `git-commit` | After each resolved ticket |
| `dev-log` | Append an entry as each ticket resolves so progress survives across sessions |

## Context a fresh agent must not rediscover

Carried forward from prior handoffs plus this session:

- The handler registry + `invokeTool` are **the** transport-neutral seam — REST executes through them exclusively; never re-implement config access or database resolution (credential-leak risk).
- Express is the v1 transport (already a hard dependency of MCP-http); the Bun.serve alternative and its dev-mode error-page gotcha are recorded in `.scratch/rest-api/spec.md` → Further Notes.
- Known pre-existing gaps deliberately NOT fixed by this feature: dead idle-reaper wiring, MCP-http per-session pool instantiation (do **not** copy into rest mode; bootstrap exists precisely so rest uses one long-lived core instead).
- Token handling is flag/env only (`PG_MCP_API_TOKEN`); the spec forbids persisting tokens into the config file. No credentials appear anywhere in these artifacts.
- Default rest port chosen distinct from http to avoid accidental collision: `--rest-port` defaults to **3839**.
