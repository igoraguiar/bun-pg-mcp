# Handoff: REST API Mode — Frontier Ticket 05 Resolved (network guards & request logging)

Date: 2026-12-03 · Project: `/home/igor/ssd/projects/bun/pg-mcp`

This session picked up from `handoff/2026-12-03-16-13-13-rest-tracker-ticket-04-discovery-health-resolved.md`. Tickets 01–04 were already resolved; this session claimed and implemented ticket **05** test-first against the existing black-box socket seam in `tests/rest.test.ts`, resolving it. No spec changes beyond a Further Notes entry recording guard defaults and one known v1 limitation.

## What was done this session

| Ticket | Result | New code | New tests |
|---|---|---|---|
| 05 network-guards-logging | **resolved** | `src/rest.ts`: body-size limit on `express.json` (default 1 MiB), `withTimeout()` helper racing `invokeTool` against a rejecting timer on the invoke path only (default 30 s), per-request single-line JSON log to stderr with injectable sink (`RestDeps.maxBodyBytes` / `timeoutMs` / `logRequest`); `src/index.ts`: rest startup banner moved stdout → stderr so stdout stays fully clean | `tests/rest.test.ts`: oversized-body rejection with handler-reach probe, hung-query timeout + fast-within-budget success, injected-sink logging across mixed statuses (incl. 401), default-sink stream-purity assertion (stdout empty, exactly one JSON line on stderr) |

Key seams introduced / reused:

- **Guards live at the app-builder edge, not in handlers.** The size guard is an Express parser option (fires pre-handler with the parser's mapped status — 413 — into the existing final error middleware); the timeout wraps the shared `invokeTool` seam via `Promise.race`, so CLI/MCP behavior is untouched and REST adds no execution path of its own. Builder stayed thin (complexity back under threshold after extracting `withTimeout`).
- **Log injection as a test seam.** `RestDeps.logRequest` defaults to writing `{method,path,status,durationMs}` as single-line JSON on `process.stderr`; tests either collect entries through the injected sink or stub both real streams to assert destination purity. Nothing ever logs headers/body, so no credential surface.

Two implementation gotchas worth remembering (both cost debug time):

- `Promise.all([work(), rejectingTimer])` never settles when work finishes first — the timer promise *only* rejects, so `all` waits for it forever. Must be `Promise.race`. Symptom if regressed: every invoke request hangs until the full timeout budget.
- Bun's SQL client is invoked as a tagged template (`db\`sql\``), not `.query()` alone; fakes in this suite must expose both shapes (see `makeFakeClient` in `tests/rest.test.ts`).

## Where things stand

Full suite green after this work: **129 pass / 0 fail**, including live-container integration tests. `bun run build` succeeds; `tsc --noEmit` clean. Real-process smoke test confirmed empty stdout and exactly one structured stderr line per request (health/invoke/413). CLI/MCP modes unaffected (regression suites pass).

Dependency graph — remaining frontier and downstream work:

```
06 live-db-integration-http-seam  ← NOW FRONTIER: real-signal e2e proofs over the HTTP seam (read-only enforcement errors on write attempts, redaction of URLs in responses, multi-db resolution rule); also carries ticket 02's end-to-end proof
07 help-skill-readme-docs         ← closer, blocked by 03+04+05 (all satisfied): main help, agent skill doc, README for the REST surface incl. /api/tools + /healthz (+ note new guard defaults here)
```

Note for 06: reuse the container-based integration pattern (`tests/sql-pool.integration.test.ts` shows the DB-container utility) but drive requests through the HTTP black-box seam instead of calling handlers directly. Known v1 limitation carried into spec Further Notes: timeout does not cancel the underlying query.

## Suggested next actions for a fresh agent

1. Claim `.scratch/rest-api/issues/06-live-db-integration-http-seam.md` (`Status: claimed`) and add the live-DB subset described in its What-to-build list, asserting only external behavior over `fetch`.
2. Then ticket 07 docs (help/skill/README) — remember to mention the guard defaults (1 MiB body cap, 30 s invoke timeout) and that per-request logs land on stderr while stdout stays clean.
3. After each subsequent ticket lands, re-run the full suite; the spec's Testing Decisions name the exact seams and prior-art files.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Primary mode for 06–07, red-green-refactor against existing bun:test suites |
| `diagnosing-bugs` | If live-DB proofs fail unexpectedly in 06 (connection lifecycle / READ ONLY transaction behavior) |
| `code-review` | Before resolving any remaining high-risk slice and again at 07 close-out |
| `git-commit` | After each resolved ticket |
| `dev-log` | Append an entry as each ticket resolves so progress survives across sessions |

## Context a fresh agent must not rediscover

Carried forward from prior handoffs plus this session:

- The handler registry + `invokeTool` are **the** transport-neutral seam — REST executes through them exclusively; never re-implement config access or database resolution (credential-leak risk). Guards wrap the seam from outside; they do not modify it.
- Express is the v1 transport (already a hard dependency of MCP-http); the Bun.serve alternative and its dev-mode error-page gotcha are recorded in `.scratch/rest-api/spec.md` → Further Notes, alongside this session's guard-default note.
- Known pre-existing gaps deliberately NOT fixed by this feature: dead idle-reaper wiring, MCP-http per-session pool instantiation (do **not** copy into rest mode).
- Token handling is flag/env only (`PG_MCP_API_TOKEN`); the spec forbids persisting tokens into the config file. No credentials appear anywhere in these artifacts. `/healthz` intentionally omits secrets even though it is unauthenticated.
- Default rest port chosen distinct from http to avoid accidental collision: `--rest-port` defaults to **3839**. Guard defaults: body cap **1 MiB**, invoke timeout **30 s** (both injectable via `RestDeps`).
- stdout purity for rest mode now includes startup banners (stderr), so anything added later must also log via stderr if it prints during serving.
