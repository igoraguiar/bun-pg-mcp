# Handoff: Connection Pool Configuration — Tickets 01 and 02 Landed; Ticket 03 Is Next

Date: 2026-12-14 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `develop`

The frontier named in the previous handoff is closed. **Ticket 01** (pool maximum from the config
file, the feature's tracer bullet) and **ticket 02** (settle the `idleTimeout` documentation
contradiction) are both implemented, reviewed and resolved. Read those two ticket files under
`.scratch/connection-pool-config/issues/` — each now carries a `## Answer` section recording what was
built and why it is shaped that way. Do not re-derive it from this file. The design itself is still
`.scratch/connection-pool-config/spec.md` + `docs/adr/0002-connection-pool-configuration.md`.

## State

- **Suite green: 233 pass / 0 fail** (baseline 215, +18), `tsc --noEmit` clean, `bun run build`
  succeeds. Verified four consecutive full runs plus the two changed files in isolation.
- Tickets 01 and 02 are `Status: resolved` with ticked checklists and `## Answer` sections.
  **Tickets 03–09 are still `ready-for-agent`.** Ticket 03 is unblocked now that 01 landed; 04 is
  gated on 03, and so on down the chain.
- Nothing is committed yet as of this writing — this handoff and the implementation go in one commit.

## What exists now, and the shape ticket 03 must extend

- **`src/pool-config.ts`** — the pure resolver, sibling to `src/mode.ts`. `resolvePool(entry)` returns
  `{ options, sources }`. `sources` is typed `Record<keyof PoolOptions, PoolSource>`, so **adding an
  option to `PoolOptions` is a compile error until both its value and its source are supplied** — that
  is the extension mechanism ticket 03 should rely on rather than hand-tracking the two lists.
- **`PoolSchema`** in `src/config.ts` carries only `max` so far. Ticket 03 adds the other four there.
- **`SqlPool.get(url, poolOptions)`** builds `new SQL({ url, ...poolOptions })` — still the single
  construction site. Options apply only at creation, which is what makes pool changes restart-only.
- **`clientForDatabase(configManager, pool, name)`** in `src/handlers.ts` is the only path from a
  config entry to a client. It replaced eight duplicated `getConfig` + `pool.get(url)` pairs and the
  one in `server.ts`'s `gen_types` prompt. Tickets that change how options are resolved should expect
  to touch this one function, not the call sites.
- **`tests/_utils_/backend-counter.ts`** — shared helper for counting real server backends. Reuse it
  for ticket 03's integration assertions instead of writing another sampler.

## The two Bun facts that cost the most time (do not rediscover)

Both were learned by writing probes that silently measured nothing:

1. **An un-awaited Bun pooled query does not start executing.** `const ops = items.map(i => sql\`…\`)`
   launches nothing; the queries start only when awaited. A sampler that runs *before* `Promise.all`
   therefore always reads an idle server and reports zero connections. Three probe rounds were
   invalidated by this before the cause was found. The sampler must run **concurrently** with the
   work, which is exactly what `peakBackendsWhile` does.
2. **The sampling connection must be excluded from its own count.** Tag it with
   `?application_name=…` (Bun forwards unrecognized URL keys to the server as startup parameters) and
   filter on that, and pin the observer to `max: 1` so it cannot inflate the count.

Also worth knowing: Bun opens connections **eagerly up to `max`**, so a `max: 8` client shows eight
backends even under six concurrent queries. That is why `peak ≤ max` is a stable assertion and why
`peak` scales with the configured value — the sensitivity check ticket 01's tests rely on.

## Ticket 02's answer, in one line

**Bun's docs are right, `bun-types` is wrong.** `idleTimeout` closes idle connections after N seconds
(`max: 2` client lost both backends between 1503 ms and 2004 ms with `idleTimeout: 2`, reproduced;
`0` or unset kept them for 6.5 s) and does **not** bound how long a caller waits for a connection
(`max: 1`, four-second holder, waiter succeeded at 4121 ms rather than failing at 1 s). Full method,
observations and the exact safe documentation sentence are in
`docs/research/bun-sql-connection-url-pool-params.md` §7. Ticket 09 is unblocked from describing this
by behavior, and an integration test may now assert idle eviction rather than pass-through only.

**Honest gap:** nothing established what *does* bound a caller's wait on an exhausted pool. Do not
let docs imply `connectionTimeout` covers it — it is documented as bounding connection
*establishment*, a different moment.

## One unexplained flake, recorded rather than hidden

One full-suite run failed `buildCore > refuses to start when defaultDatabase is unset…`
(`tests/bootstrap.test.ts`). It did **not** reproduce in the file in isolation or in four subsequent
full runs, and that test is untouched by this change. This machine has a real
`~/.config/pg-mcp/config.json`, and the suite shares one process across files while
`tests/_utils_/db-container.ts` installs `process.on("exit")` handlers that spawn `docker rm` — so
interleaving is a plausible cause, and the new integration file adds container churn that could raise
the odds. **If it recurs, chase it as its own ticket**; do not bundle it into pool work.

## Deferred on purpose — including one found during review

- **Pre-existing and NOT touched:** `pg_db_update` and `pg_db_remove` call `pool.evict(args.name)`,
  but the client cache is keyed by **URL**, so those evictions are no-ops. Updating a database's URL
  therefore leaves the old client in the cache. Found while reviewing this diff; deliberately left
  alone because fixing it changes tool behavior outside ticket 01's scope. **Worth its own ticket.**
- **Dead `ttl` field + never-started idle reaper** — still out of scope (ADR 0002), still its own
  ticket.
- **Pre-existing double `startWatching`** in mode-off stdio/rest paths.
- **`AGENTS.md`'s directory map is incomplete** — it never listed `mode.ts`, `args.ts`, `bootstrap.ts`,
  `invoke.ts` or `rest.ts`. This change added the `pool-config.ts` line only; filling the rest is
  unrelated doc maintenance.
- **`develop` is 12 commits ahead of `origin/develop` and unpushed.** Do not push unless asked.

## Harness facts that still hold

- **No sub-agent / Task / background-agent tool exists here.** The `code-review`, `research`,
  `grilling` and `prototype` skills all describe parallel sub-agents; run their work inline. This
  session ran the review's two axes inline and it was enough.
- `.agents/` and `skills-lock.json` are **untracked on purpose**. Do not commit them.
- `.agents/skills/*` (including `implement`, `tdd`, `to-spec`, `to-tickets`, `handoff`) are **not** in
  `available_skills` — read the `SKILL.md` files directly.
- The `handoff` skill says save to `$TMPDIR`; **this repo tracks handoffs under `handoff/`** — commit
  them there.
- **No formatter/linter gate.** Gate on `tsc --noEmit` (strict) and `bun test`. Integration tests need
  Docker; it is available and the testcontainers harness works.
- `ask_user_question` rejects a `header` over 16 characters, and the user prefers **one** clarifying
  question per call, with a recommended option.

## Working relationship

The user confirmed the scope question ("which frontier tickets?") by choosing **01 + 02**, and wanted
the question asked via `ask_user_question` rather than assumed. Beyond that they were hands-off: the
implementation, the review fixes and the doc updates ran without intervention.

## Practices worth keeping

- **Mutation-check the test that carries the claim.** Deleting `resolvePool(entry).options` at the
  funnel made the end-to-end test fail (1330 ms, one wave instead of two). Without that, a test could
  have passed while proving nothing — and three earlier probes did exactly that.
- **Probe before asserting.** Writing the integration test only after the observation technique was
  validated is what kept `peak ≤ max` and the wave-count assertion from being flaky.
- **Check the observation channel, not just the result.** The count was wrong for three rounds because
  the sampler and the observer were both unvalidated; reading the actual `pg_stat_activity` rows
  settled it in one run.

## Suggested skills

| Skill | When |
|---|---|
| `implement` | **Primary next action: ticket 03** — the remaining four pool options with per-field fallback, plus the seconds-vs-milliseconds note in the config example. Read `.agents/skills/implement/SKILL.md`. |
| `tdd` | Ticket 03 is behavioral. Red-green at the resolver seam first; `sources` typing will force the compile errors that point at what to add. |
| `prototype` | Ticket 03's integration assertions are pass-through only until ticket 02's answer is used — reuse `tests/_utils_/backend-counter.ts`. |
| `code-review` | Per ticket (uncommitted diff vs `HEAD`), both axes **inline**. |
| `git-commit` | Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry when ticket 03 lands. |
| `domain-modeling` | Ticket 09 adds pooling vocabulary to `GLOSSARY.md`; ticket 02's finding is now the authority for how `idleTimeout` is worded. |
| `completion-report` | At feature close, after all nine tickets land. |

## Do not rediscover

Settled by ADR 0002 and unchanged: values are **seconds** (the file mixes units, since `ttl` is
milliseconds); field names are **camelCase** in config and **snake_case only** in URLs; precedence is
**CLI flag > config `pool` field > URL parameter > env var > Bun default**, resolved **per field**;
env vars are **defaults, not ceilings**; invalid values **fail startup naming key and source**; two
entries sharing a URL must **agree** or startup fails (ticket 07); pool changes **require restart**;
the client cache stays **keyed by URL only**. Bun's defaults: `max 10`, `connectionTimeout 30`,
`idleTimeout 0`, `maxLifetime 0`, `prepare true`.

Newly settled by measurement, not opinion: Bun opens connections eagerly up to `max`; an un-awaited
pooled query does not start; and `idleTimeout` is idle eviction, not a wait bound (ticket 02).