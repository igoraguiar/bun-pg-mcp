# Handoff: REST API Mode — Frontier Ticket 06 Resolved (live-database integration proofs over REST)

Date: 2026-12-03 · Project: `/home/igor/ssd/projects/bun/pg-mcp`

This session picked up from `handoff/2026-12-03-16-36-27-rest-tracker-ticket-05-guards-logging-resolved.md`. Tickets 01–05 were already resolved; this session claimed and implemented ticket **06** test-first against a **real PostgreSQL container**, resolving it. No spec changes; no product code changed — this was a proof/testing ticket over the existing seams. One follow-up ticket (08) was created to carry ticket 02's real-signal shutdown proof, per an explicit user decision.

## What was done this session

| Ticket | Result | New code | New tests |
|---|---|---|---|
| 06 live-db-integration-http-seam | **resolved** | none (proofs only) | `tests/rest.integration.test.ts`: one shared live-container suite proving read-only enforcement on network writes, credential redaction on every response path, database-resolution parity vs the CLI core, and real-data introspection through the REST surface |

Key seam choice:

- **Un-mocked resolution/redaction/enforcement.** Unlike `tests/rest.test.ts` (which fakes config + pool to prove HTTP wiring), this suite injects the **real `ConfigManager`** (backed by a temp on-disk file via `fs.mkdtemp`) and the **real `SqlPool`** pointed at one live container URI, reusing only the black-box socket helper (`createRestApp` → ephemeral port → native `fetch`). That means Zod validation, `resolveDatabaseName`, `redactCredentials`, and READ ONLY transaction enforcement all run exactly as in production. Each server closes its pool in a `finally` so no idle sockets outlive a test.

Two findings worth remembering (both surfaced while authoring):

- **The "Multiple databases … errors" branch of `resolveDatabaseName` is effectively unreachable.** The resolver falls back to `defaultDbName = dbNames.find(...) || dbNames.at(0)`, which always yields a name for any non-empty config — so multi-db-without-name *never* errors; it deterministically resolves to the first/default configured db. Ticket 06 box 3 was therefore written as **parity** (REST payload === CLI `invokeTool` payload on identical inputs) rather than asserting an error that doesn't exist. Recorded in the issue Answer.
- **Resolution parity is proven by comparison, not hard-coded strings.** For single-db optional arg, multi-db fallback, and default-fallback, the REST HTTP envelope is compared field-for-field against `invokeTool(tool,args,{configManager,pool})` run against the same deps (`payload()` strips volatile timing/timestamp). This matches the spec's "match other transports exactly."
- Bun SQL client seeding uses the tagged template form (`client\`sql\``), consistent with the gotcha noted in ticket 05's handoff.

## Where things stand

Full suite green after this work: **137 pass / 0 fail**, including all live-container integration tests. `bun run build` succeeds; `tsc --noEmit` clean. The new file adds 8 passing tests over one shared container (~2–4 s once the container is up). No regressions to stdio/http/cli.

Dependency graph — remaining frontier and downstream work:

```
07 help-skill-readme-docs         ← NOW FRONTIER: closer blocked by 03+04+05 (all satisfied); main help, agent skill doc, README for the REST surface incl. /api/tools + /healthz (+ note new guard defaults)
08 graceful-shutdown-e2e-live     ← NEW follow-up (ready-for-agent): ticket 02's real-signal proof — spawn long-lived mode → SIGTERM/SIGINT → assert no lingering idle DB connections on a live container
```

Ticket 06's four checklist boxes are done. Ticket 08 was intentionally carved out so it does not block docs.

## Suggested next actions for a fresh agent

1. Claim `.scratch/rest-api/issues/07-help-skill-readme-docs.md` (`Status: claimed`) and write the help/skill/README coverage for the REST surface. Remember to document: `--rest-host`/`--rest-port`/`--api-token`, `/api/invoke` + `/api/tools` + `/healthz`, Bearer auth header, loopback-only-when-unauthenticated default, **guard defaults** (body cap 1 MiB, invoke timeout 30 s), per-request logs on stderr while stdout stays clean, and the known v1 limitation that timeout does not cancel the underlying query.
2. Then optionally ticket 08 (real-signal shutdown proof). It is independent; see its file for the exact acceptance criteria and the `pg_stat_activity` idle-backend probe pattern.
3. After each subsequent ticket lands, re-run the full suite; the spec's Testing Decisions name the seams and prior-art files.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Primary mode if any remaining slice needs behavior changes (docs won't) |
| `code-review` | Before closing out docs at 07 if code touches anything |
| `diagnosing-bugs` | If 08's live-container spawn/shutdown assertions misbehave (connection lifecycle / signal handling) |
| `git-commit` | After each resolved ticket |
| `dev-log` | Append an entry as each ticket resolves so progress survives across sessions |

## Context a fresh agent must not rediscover

Carried forward from prior handoffs plus this session:

- The handler registry + `invokeTool` are **the** transport-neutral seam — REST executes through them exclusively; guards wrap from outside, they do not modify the seam. `tests/rest.integration.test.ts` proves that parity holds against a real DB.
- **Resolution rule nuance:** multi-database without an explicit `database` argument does NOT error in v1 — it deterministically falls back to the first/default configured db (`resolveDatabaseName`). Any doc written for 07 should reflect actual behavior (or flag the spec/implementation gap explicitly), not the unreachable "Multiple databases … errors" message.
- Express is the v1 transport; Bun.serve alternative + dev-mode error-page gotcha recorded in `.scratch/rest-api/spec.md` → Further Notes along with guard defaults and the timeout-does-not-cancel limitation.
- Known pre-existing gaps deliberately NOT fixed by this feature: dead idle-reaper wiring, MCP-http per-session pool instantiation (do **not** copy into rest mode).
- Token handling is flag/env only (`PG_MCP_API_TOKEN`); never persisted into config. No credentials appear anywhere in these artifacts; `/healthz` intentionally omits secrets even though unauthenticated. Default rest port **3839**; guard defaults body cap **1 MiB**, invoke timeout **30 s** (both injectable via `RestDeps`).
- stdout purity for rest mode includes startup banners (stderr); anything printed during serving must go to stderr.
