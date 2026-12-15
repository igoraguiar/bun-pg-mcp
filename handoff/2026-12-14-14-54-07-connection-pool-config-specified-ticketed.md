# Handoff: Connection Pool Configuration — Specified and Ticketed; Implementation Has Not Started

Date: 2026-12-14 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `develop` (clean, **11 commits ahead of `origin/develop`**, unpushed)

A new feature has been designed, specified and broken into tickets. **No production code has been written for it yet.** The design is fully settled — it was grilled to completion with the user, decision by decision, and every choice is recorded. **Read `.scratch/connection-pool-config/spec.md`, `docs/adr/0002-connection-pool-configuration.md`, and `docs/research/bun-sql-connection-url-pool-params.md` for what the feature is and why it is shaped this way — do not re-derive it from this file.** This handoff records only state, the working frontier, and what the next session needs to avoid wasting time on.

## State

- **ADR 0002 committed** (`b88f2d9`, with the research note). **Spec + nine tickets committed** (`4b4efb7`). Nothing else changed; working tree clean apart from the intentionally-untracked `.agents/` and `skills-lock.json`.
- Tickets 01–09 live in `.scratch/connection-pool-config/issues/`, all `Status: ready-for-agent`, each with explicit `**Blocked by:**` edges.
- **The frontier is two tickets wide: 01 and 02 have no blockers and can run in parallel.** Everything else is gated. Ticket 01 is the tracer bullet — it establishes the `pool` schema block, the pure resolver, and the single point where pg-mcp's configuration becomes the SQL client's options.
- Suite is green from the previous feature: **215 pass / 0 fail**, `tsc --noEmit` clean, `bun run build` succeeds (verified on `develop` at merge time).

## Facts about the current code the tickets rely on (verified this session)

- **One client construction site.** `src/sql-pool.ts` builds the SQL client from a **bare connection string** (`new SQL(database)`). Ticket 01 changes this single line's shape; no second site may appear.
- **The client cache is keyed by connection URL**, while config entries are keyed by **name** — so two names can share a URL. Today that is harmless; it is why the duplicate-URL agreement rule (ticket 07) exists.
- **`reconcile` compares URLs only.** It evicts clients for removed databases and creates clients for new ones, and deliberately does nothing when only settings change. That existing behavior is exactly what ticket 01 must pin with a regression test, not change.
- **The `ttl` config field is dead**: stored, displayed by `pg_db_list`, settable via `pg_db_add`/`pg_db_update`, and never applied — `setTTL` is never called and the idle reaper is never started in production. **Deliberately out of scope** (ADR 0002), tracked as its own follow-up. Do not "fix" it while implementing pool config.
- **Prior art for the seam:** `src/mode.ts` exports a pure `resolveMode(cli, env, config)` and `tests/mode.test.ts` tests it with injected argv, a stubbed environment and a config object. The new pool resolver is meant to be a sibling in exactly that shape.

## The one open technical question (ticket 02 — do this early)

Bun's documentation says `idleTimeout` **closes idle connections after N seconds**; Bun's shipped type declarations say it is **the maximum time to wait for a connection to become available**. These are different behaviors and the contradiction is unresolved. It is not a design blocker — the option is exposed either way — but it **blocks honest documentation and any behavioral test assertion**. Ticket 02 settles it empirically against a live PostgreSQL; ticket 09 is blocked by 02 precisely so docs describe observed behavior. Until then, tests may assert only that the value is passed through.

## Working relationship established this session

- **The user wants clarifying questions asked one at a time with `ask_user_question`**, not a wall of questions in prose. They rejected a multi-question round explicitly. Keep recommending an option in each question's description.
- The user chose the **full** pool surface (all five Bun options) over the narrower minimum, nested `pool` config shape, `--pool-*` CLI flags, and URL parameters as an escape hatch — with the explicit reason that **URL params matter in single-database mode with no config file**, where the URL is the only per-database configuration. Preserve that rationale; it is why an otherwise-redundant surface is in scope.
- The user accepted every "Recommended" option except the two above, and directed the landing order: **ADR → `/to-spec` → `/to-tickets`**. Implementation order has not been chosen yet.

## Harness facts that cost time (carried forward, plus one new)

- **There is no sub-agent / Task / background-agent tool in this harness.** The `research` and `grilling` skills both say "spin up a background agent" — that is **not possible here**. Run the work directly and say so; do not spend turns hunting for the mechanism. This is now recorded in the research note's method caveat.
- `.agents/` and `skills-lock.json` are **untracked on purpose**. Do not commit them without asking.
- `.agents/skills/` (including `implement`, `tdd`, `to-spec`, `to-tickets`, `handoff`) are **not in `available_skills`** — read the `SKILL.md` files directly before following them.
- The `handoff` skill says save to `$TMPDIR`; **this repo tracks handoffs under `handoff/` — commit them there** (task instruction wins).
- **No formatter/linter gate.** Gate on `tsc --noEmit` (strict) and `bun test`.
- Integration tests need a live PostgreSQL via the existing testcontainers harness (`tests/sql-pool.integration.test.ts` is the model).

## Mistakes from this session — do not repeat

- **I looped.** The user called it out mid-session. I burned several turns probing for a non-existent sub-agent tool and re-reading the same type-declaration block for a doc discrepancy, instead of accepting "this harness has no such tool" and shipping. When a capability search comes back empty twice, conclude and move on.
- A `codemode` batch-write call that **built a dict of contents but wrote nothing** (it returned keys and a placeholder string). Verify with `ls` that files actually exist after batching writes.
- A `write` call left a stray `</content>` tag at the end of the ADR. Check file tails after long writes — same family of error as the earlier truncated write.
- `ask_user_question` rejects a `header` over 16 characters. Keep headers short.

## Practices worth keeping

- Grilling the design as a tree, one frontier question at a time, produced a spec the user approved without edits and a ticket breakdown approved first try. That order — **research primary sources, then grill, then ADR, then spec, then tickets** — is cheap and worked well.
- Research **before** deciding. The URL-parameter idea looked clean and was a footgun (Bun reads only snake_case URL keys, values are seconds, and unrecognized keys are forwarded to the PostgreSQL server as startup parameters). Had we designed first and researched later, we would have shipped that trap.
- Cite primary sources for anything a future ticket must assert; distinguish "documented" from "verified" explicitly.

## Suggested skills

| Skill | When |
|---|---|
| `implement` | **Primary next action.** Work the frontier: ticket 01 (tracer bullet) and/or ticket 02. Read `.agents/skills/implement/SKILL.md` — it is not in `available_skills`. |
| `tdd` | Tickets 01–08 are behavioral. Red before green against the pure resolver seam; integration tests where a claim concerns real connection limits. |
| `research` | Ticket 02 is a research ticket. Note the no-sub-agent constraint above. |
| `prototype` | Also fits ticket 02 — a throwaway script against live PostgreSQL to answer a behavior question, not shipped. |
| `git-commit` | Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry when a ticket lands. |
| `code-review` | Per ticket (uncommitted diff vs `HEAD`) and at feature close (`git diff develop...HEAD`) — run both axes **inline**, no sub-agents. |
| `domain-modeling` | Ticket 09 adds pooling vocabulary to `GLOSSARY.md`. Do not reopen locked decisions; challenge changes against ADR 0002. |
| `completion-report` | At feature close, after all nine tickets land. |

## Deferred on purpose (do not "fix" outside a ticket)

- **Dead `ttl` field + never-started idle reaper.** Separate ticket, own design questions (per-database TTL is ignored by a pool-wide reaper). Bundling it was explicitly rejected.
- **Pre-existing double `startWatching`** in mode-off stdio/rest paths — an orphaned `fs.watch`, mitigated by debounce and `process.exit`. Noted in the single-database-mode completion report as an unassigned follow-up.
- **CLI `--help` is not mode-aware** — user-accepted limitation, discovery-only, no security gap.
- **`develop` is 11 ahead of `origin/develop` and unpushed.** Do not push or delete the merged `single-database-mode` branch unless the user asks.

## Do not rediscover

These are settled decisions in ADR 0002, not oversights: values are **seconds** (the file therefore mixes units, since `ttl` is milliseconds); field names are **camelCase** in config and **snake_case only** in URLs; precedence is **CLI flag > config `pool` field > URL parameter > env var > Bun default**, resolved **per field**, never per block; env vars are **defaults, not ceilings**; invalid values **fail startup naming key and source** rather than warning; two entries sharing a URL must **agree** on resolved settings or startup fails; pool changes **require restart** (never rebuild a client under in-flight queries); the client cache stays **keyed by URL only**. Bun's defaults worth knowing: `max 10`, `connectionTimeout 30`, `idleTimeout 0`, `maxLifetime 0`, `prepare true`.

Also settled by code, not opinion: pg-mcp read-only queries run through `pg.begin("READ ONLY", …)`, and `begin` reserves a dedicated connection — so concurrent tool calls against one database genuinely hold multiple connections, which is why `max` matters here at all.

Previous feature (single-database mode) is **complete and merged into `develop`**; its handoffs and completion report remain the record for that work.
