# Handoff: REST API Mode — Frontier Tickets 01 & 02 Resolved

Date: 2026-12-03 · Project: `/home/igor/ssd/projects/bun/pg-mcp`

This session picked up from `handoff/2026-12-03-15-30-00-rest-api-mode-planning.md`. The planning artifacts were already committed (`a63304a`); this session implemented the two frontier tracker tickets test-first and resolved them. Nothing about the spec or ticket breakdown changed.

## What was done this session

| Ticket | Result | New code | New tests |
|---|---|---|---|
| 01 shared-invocation-core | **resolved** | `src/invoke.ts` (`invokeTool(toolName, args, { configManager, pool })` → canonical `ToolEnvelope`) | `tests/invoke.test.ts` (injected fakes, no DB) |
| 02 server-bootstrap-shutdown | **resolved** | `src/bootstrap.ts` (`buildCore()`, `installGracefulShutdown(closeAll)`), stdio branch wired to it | `tests/bootstrap.test.ts` |

Key seams introduced (the REST tracer bullet in ticket 03 builds directly on these):

- `invokeTool` is now the single validation/timing/envelope surface for every non-MCP transport. CLI's `runTool` delegates to it; byte-for-byte identical output verified by regression run.
- `buildCore()` gives long-lived modes one shared ConfigManager+SqlPool with auto-reload→pool reconciliation wired exactly once. `installGracefulShutdown` closes pooled connections then exits cleanly on SIGINT/SIGTERM (idempotent, injectable for testing).

Both tickets carry an appended `## Answer` and are set `Status: resolved`. A `DEV_LOG.md` entry was added at repo root.

## Where things stand

Full suite green after this work: **101 pass / 0 fail**, including the live-container integration tests. `bun run build` succeeds; `tsc --noEmit` clean.

Dependency graph — remaining frontier and downstream work:

```
03 rest-tracer-invoke-auth       ← NOW FRONTIER (was blocked by 01+02)
04 discovery-health-endpoints    ← blocked by 03
05 network-guards-logging        ← blocked by 03
06 live-db-integration-http-seam ← blocked by 03 (also carries the real-signal end-to-end proof of ticket 02)
07 help-skill-readme-docs        ← closer, blocked by 03+04+05
```

## Suggested next actions for a fresh agent

1. Claim `.scratch/rest-api/issues/03-rest-tracer-invoke-auth.md` (`Status: claimed`) and implement test-first against the spec's one new black-box seam (full-app over real sockets via native fetch): `POST /api/invoke`, Bearer auth middleware (constant-time compare), and the four-way status mapping (200/400/404/500). It consumes `invokeTool` for execution and Express per the spec's transport decision.
2. This is the highest-risk slice in the feature — run the `code-review` skill before resolving it, against **both** the spec and the Standards axis.
3. After each subsequent ticket lands, re-run the full suite; the spec's Testing Decisions name the exact seams and prior-art files.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Primary mode for tickets 03–06, red-green-refactor against the existing bun:test suites |
| `clean-code-principles` | During 03 — the REST app builder must stay thin and delegate all execution to the shared core |
| `diagnosing-bugs` | If live-DB proofs fail unexpectedly in 06 (connection lifecycle / READ ONLY behavior) |
| `code-review` | Before resolving 03 (highest-risk slice) and again at 07 close-out |
| `git-commit` | After each resolved ticket |
| `dev-log` | Append an entry as each ticket resolves so progress survives across sessions |

## Context a fresh agent must not rediscover

Carried forward from the planning handoff plus this session:

- The handler registry + `invokeTool` are the transport-neutral seam — REST executes through them exclusively; never re-implement config access or database resolution (credential-leak risk).
- Express is the v1 transport (already a hard dependency of MCP-http); Bun.serve alternative and its dev-mode error-page gotcha are recorded in `.scratch/rest-api/spec.md` → Further Notes.
- Known pre-existing gaps deliberately NOT fixed by this feature: dead idle-reaper wiring, MCP-http per-session pool instantiation (do **not** copy into rest mode; ticket 02's bootstrap exists precisely so rest uses one long-lived core instead).
- Token handling is flag/env only (`PG_MCP_API_TOKEN`); the spec forbids persisting tokens into the config file. No credentials appear anywhere in these artifacts.
