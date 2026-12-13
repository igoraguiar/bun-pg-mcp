# Handoff: Single-Database Mode — Ticket 03 Landed, Next Is Ticket 04 (`--database-url`)

Date: 2026-12-12 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-12-20-27-29-single-database-mode-ticket-02-landed.md`. The design decisions, spec, ADR and glossary are still authoritative — **read `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`, not this file, for what the feature is.** This handoff only records what changed since and what the next session needs that no artifact captures.

## State

- **Ticket 03 resolved and committed** on `single-database-mode` (the commit that also adds this handoff). Details in the ticket's `## Answer` section (`.scratch/single-database-mode/issues/03-env-cli-sources.md`) and the `DEV_LOG.md` entry — not repeated here.
- Full suite: **189 pass / 0 fail** (baseline before this session was 180), `tsc --noEmit` clean, `bun run build` succeeds.
- **Ticket 04 is the next frontier** (`.scratch/single-database-mode/issues/04-database-url.md`), unblocked by 01. Agreed order: **02 → 03 → 04 → 05 → 06**. Claim 04 by setting its `Status:` line before starting.

## What ticket 03 changed (orientation, not duplication)

- `src/args.ts` — `parseMainArgs` accepts `--single-database` (boolean). The `--version` "don't consume the next argv entry" special case was generalized into a `booleanFlags` set.
- `src/bootstrap.ts` — `buildCore(cli: ModeCliArgs = {})` now resolves the mode with `resolveMode(cli, process.env, config)`.
- `src/index.ts` — stdio + rest pass `{ singleDatabase: args.singleDatabase }`.
- Tests: `tests/args.test.ts` (+5), `tests/bootstrap.test.ts` (+4; harness saves/restores `PG_MCP_SINGLE_DATABASE` and passes CLI args).

## Ticket 04 landmines (verified by reading the code, not yet written down anywhere)

1. **The hard part of `resolveMode` is already done.** `resolveMode` in `src/mode.ts` already treats a trimmed, non-empty `cli.databaseUrl` as `{ singleDatabase: true, fixedDatabaseUrl }` and short-circuits **above** every other source — so "implies the mode" and "wins over an explicit env/config disable" are already implemented and tested (ticket 01's precedence matrix). Ticket 04 is wiring + fixed-database handling, **not** new precedence logic.
2. **`--database-url` is a STRING flag, not boolean.** In `src/args.ts` add it to `knownFlags` and the `parseArgs` options as `{ type: "string" }` and extend `MainArgs`. Do **not** add it to `booleanFlags` — it must consume the next argv entry (like `--mode`/`--http-host`).
3. **`buildCore`'s `resolveFixedDatabase` only handles the config-declared case.** For `--database-url` the fixed database **is the URL**: the `defaultDatabase` requirement is waived, the pool TTL defaults to 60000, and the config's `databases` map is ignored (spec, Implementation Decisions). `buildCore` must branch on `mode.fixedDatabaseUrl` and skip the `defaultDatabase` validation in that case.
4. **The invocation path is the real design question.** Tool handlers resolve a database via `resolveDatabaseName(configManager, args.database)` → name, then `configManager.getConfig(name)` → `{url, ttl}`, then `pool.get(url)` (see `src/handlers.ts`). With `--database-url` there is **no config entry**, so that path breaks. Decide how the fixed URL reaches the handlers — e.g. thread the resolved mode through `invokeTool`/handlers, or have `buildCore` present a synthetic config — and confirm the approach with the user if it is not obvious. This is the one place ticket 04 may be larger than the ticket implies; **stop and re-confirm scope if so.**
5. **The URL is runtime-only — never persist it.** `loadConfig`'s ENOENT branch writes a bootstrap config when `POSTGRES_URL` is set; make sure a `--database-url` run never writes that URL into any config file (spec: "never persisted", ADR-0001).
6. **Validate the connection string at startup** so typos fail before the first query (spec). The ticket wording puts acceptance in the parser and the failure "at startup"; pick one seam and keep the error clear.
7. **Credential redaction must apply to the supplied URL in every output path**, and the startup log line names the URL's database name with credentials redacted (spec, Observability). The existing `redactCredentials` helper in `src/handlers.ts` is the prior art.
8. **Do not build a stdio test harness** (carried). Ticket 04's tests belong at the main-args parser seam, the bootstrap seam (temp config files), and the existing pure-module precedence suite; the live-database subset follows the existing container pattern.

## Harness facts that cost time (carried + new)

- **There is no sub-agent/Task tool in this harness.** Run the `code-review` skill's two axes inline — Standards and Spec — and keep them separate. Fixed point for a branch review is `develop`; for a single ticket, review the uncommitted diff against `HEAD`.
- The `implement` skill lives at `.agents/skills/implement/SKILL.md` and is **not** in `available_skills` — read the file directly.
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking. Handoff files **are** tracked — keep committing them.
- **The MCP SDK keeps `_registeredTools` / `_registeredPrompts` private** — verify the MCP surface with a **throwaway** stdio smoke test (spawn `bun run src/index.ts --mode stdio` with `PG_MCP_CONFIG_PATH` set; write `initialize` / `notifications/initialized` / `tools/list` as newline-delimited JSON-RPC to stdin; parse stdout), never a committed harness.
- **Watcher-skip is observable without a harness** via pooled-client identity: `pool.get(url)` returns the *same* `SQL` client unless a reconcile evicted it.
- **`createMcpServer`'s prompt callback needs an explicit args type annotation** — the generic `ZodRawShape` from `deriveToolCatalog` degrades the inferred args to an index-signature `any` and trips `noImplicitAny`.
- **`buildCore` now takes `cli: ModeCliArgs = {}`.** Ticket 04 will pass `{ singleDatabase: args.singleDatabase, databaseUrl: args.databaseUrl }` (or equivalent).

## Practices worth keeping

- **Mutation-test every new suite.** This session: 3 bugs (drop `--single-database` from `knownFlags`; ignore the CLI source; ignore the env source), each isolating exactly the right tests.
- Red before green, one vertical slice at a time.
- A throwaway end-to-end smoke test (not committed) is cheap insurance that a tracer bullet works over the real transport.

## Mistakes from this session — do not repeat

- (Carried) A `write` call was truncated mid-file in an earlier session. Re-write the whole file rather than patching a partial one.
- A code comment initially claimed a boolean flag would "swallow a following flag's value" — inaccurate (a flag's value never sits directly after another flag). The real risk is a stray non-flag entry being rejected as a positional. Verify comment claims against the actual control flow.

## Suggested skills

| Skill | When |
|---|---|
| `tdd` | Implementing tickets 04–06. The spec's Testing Decisions name the seams; use them rather than inventing new ones. |
| `code-review` | After each ticket. Run both axes inline — no sub-agents exist here. Fixed point for a branch review is `develop`. |
| `git-commit` | After each ticket lands. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry as each ticket resolves, so progress survives across sessions. |
| `completion-report` | When all six tickets close out. |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. Ticket 04's "how does the fixed URL reach the handlers" is a wiring decision, not a locked design point — surface it if ambiguous. |

## Deferred on purpose (do not "fix" in ticket 04)

- **HTTP + REST still serve the full tool surface in mode** until ticket 05 (REST/CLI enforcement + `/healthz` mode indicator).
- **User-facing docs** (README config schema, `--help`, the printed skill document) are ticket 06. The README's "Configuration Schema" section already omits `defaultDatabase` (pre-existing gap) — ticket 06 should bring it current.
- **Startup config errors render with Bun's default stack trace**; the message itself is clear and matches how existing invalid-config errors render.

## Do not rediscover

The prior handoffs' "Context a fresh agent must not rediscover" sections still hold in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights.