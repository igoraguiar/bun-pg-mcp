# Handoff: Connection Pool Configuration — Ticket 03 Landed; Ticket 04 Is Next

Date: 2026-12-14 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `connection-pool-config`

**Ticket 03** (the remaining four pool options, configurable per database) is implemented, reviewed
and resolved. Read `.scratch/connection-pool-config/issues/03-remaining-pool-options-config.md` — it
now carries an `## Answer` section with the implementation details; do not re-derive them from this
file. The design remains `.scratch/connection-pool-config/spec.md` +
`docs/adr/0002-connection-pool-configuration.md`.

## State

- **Suite green: 265 pass / 0 fail** (baseline 233, +32), `tsc --noEmit` clean, `bun run build`
  succeeds.
- Ticket 03 is `Status: resolved` with ticked checklist and `## Answer`.
- **Tickets 04–09 are still `ready-for-agent`.** Ticket 04 is unblocked now that 03 landed; 05 is
  gated on 04, and so on down the chain.
- Everything for this session (code, tests, README note, ticket 03 status/answer, DEV_LOG entry, this
  handoff) goes in one commit.

## What exists now, and the shape ticket 04 must extend

- **`src/pool-config.ts`** — `PoolOptions` has all five fields (`max`, `idleTimeout`,
  `connectionTimeout`, `maxLifetime`, `prepare`); `resolvePool(entry)` materializes Bun's defaults
  (`10`, `0`, `30`, `0`, `true`) with `??` (so `prepare: false` survives) and reports `"config"` or
  `"default"` per field in `sources: Record<keyof PoolOptions, PoolSource>`.
- **`src/config.ts`** — `PoolSchema` has all five fields; the three timeouts are
  `z.number().finite().min(0).optional()`, `prepare` is `z.boolean().optional()`.
  Zod still strips unknown keys.
- **No second construction site** — `clientForDatabase` → `resolvePool` → `SqlPool.get` →
  `new SQL({ url, ...poolOptions })`.
- **`tests/_utils_/backend-counter.ts`** now exports `countClientBackends(observer)` in addition to
  `peakBackendsWhile`; the ticket-03 integration test uses it to observe `idleTimeout: 2` closing
  backends (ticket 02's verified behavior).

## Ticket 03 review, in brief

Both axes run inline (no sub-agent tool). Spec: all checklist items met; the seconds-vs-milliseconds
note lives in the README fields beside the config schema/example rather than inside the JSON example
(JSON cannot carry comments). Standards fixes applied: stray JSDoc blank line in `src/config.ts`,
unused `it.each` tuple element in `tests/pool-config.test.ts`, missing EOF newline and
`idleTimeout: 1` → `2` in the integration test for margin under load.

## Deferred on purpose — unchanged from the previous handoff

- Pre-existing `pg_db_update` / `pg_db_remove` call `pool.evict(args.name)` while the cache is keyed
  by URL — no-ops; worth its own ticket, do not bundle into pool work.
- Dead `ttl` field + never-started idle reaper — separate ticket, out of scope (ADR 0002).
- Pre-existing double `startWatching`; `AGENTS.md` directory map still incomplete.
- `develop` is ahead of `origin/develop` and unpushed — do not push unless asked.

## Harness facts that still hold

- **No sub-agent / Task / background-agent tool exists here.** Run `code-review` skill work inline.
- `.agents/` and `skills-lock.json` are **untracked on purpose**. Do not commit them.
- `.agents/skills/*` are **not** in `available_skills`; read the `SKILL.md` files directly.
- This repo tracks handoffs under `handoff/` (not `$TMPDIR`).
- **No formatter/linter gate.** Gate on `tsc --noEmit` (strict), `bun test`, `bun run build`.
  Integration tests need Docker (available, testcontainers works).
- `ask_user_question` rejects a `header` over 16 characters; user prefers one clarifying question per
  call with a recommended option.
- The `README.md` "Connection Pooling" section still contains pre-existing, inaccurate claims about
  `ttl` and the idle reaper; leave it for ticket 09 unless it blocks your ticket.

## Suggested skills

| Skill | When |
|---|---|
| `implement` | **Primary next action: ticket 04** — environment-variable defaults for all five pool options. Read `.agents/skills/implement/SKILL.md`. |
| `tdd` | Ticket 04 is behavioral at the pure resolver seam (`resolvePool` gains env input; add `"env"` to `PoolSource`). |
| `code-review` | Per ticket (uncommitted diff vs `HEAD`), both axes **inline**. |
| `git-commit` | Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry when ticket 04 lands. |

## Do not rediscover

Settled by ADR 0002 and unchanged: values are **seconds** (the file mixes units, since `ttl` is
milliseconds); field names are **camelCase** in config and **snake_case only** in URLs; precedence is
**CLI flag > config `pool` field > URL parameter > env var > Bun default**, resolved **per field**;
env vars are **defaults, not ceilings**; invalid values **fail startup naming key and source**; two
entries sharing a URL must **agree** or startup fails (ticket 07); pool changes **require restart**;
the client cache stays **keyed by URL only**. Bun's defaults: `max 10`, `connectionTimeout 30`,
`idleTimeout 0`, `maxLifetime 0`, `prepare true`.

Settled by measurement (ticket 02): Bun opens connections eagerly up to `max`; an un-awaited pooled
query does not start executing; `idleTimeout` closes idle connections after N seconds and does not
bound a caller's wait on an exhausted pool (safe documentation sentence in
`docs/research/bun-sql-connection-url-pool-params.md` §7). Nothing establishes what does bound that
wait — do not let docs imply `connectionTimeout` covers it.
