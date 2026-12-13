# Handoff: Single-Database Mode — Ticket 04 Landed, Next Is Ticket 05 (REST + CLI Enforcement)

Date: 2026-12-12 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-12-20-40-51-single-database-mode-ticket-03-landed.md`. The design decisions, spec, ADR and glossary are still authoritative — **read `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`, not this file, for what the feature is.** This handoff only records what changed since and what the next session needs that no artifact captures.

## State

- **Ticket 04 resolved and committed** on `single-database-mode` (the commit that also adds this handoff). Details in the ticket's `## Answer` section (`.scratch/single-database-mode/issues/04-database-url.md`) and the `DEV_LOG.md` entry — not repeated here.
- Full suite: **201 pass / 0 fail** (baseline before this session was 189), `tsc --noEmit` clean, `bun run build` succeeds.
- **Ticket 05 is the next frontier** (`.scratch/single-database-mode/issues/05-rest-cli-enforcement.md`), unblocked by 02. Agreed order: **02 → 03 → 04 → 05 → 06**. Claim 05 by setting its `Status:` line before starting.

## What ticket 04 changed (orientation, not duplication)

- `src/args.ts` — `parseMainArgs` accepts `--database-url <url>` (string flag).
- `src/config.ts` — `ConfigManager` takes an optional in-memory `fixedConfig`; `loadConfig` returns it when set; `ConfigManager.forFixedDatabase` factory.
- `src/bootstrap.ts` — `buildCore` validates the URL, presents it via an in-memory synthetic config, waives the `defaultDatabase` requirement, and logs the database name from the URL.
- `src/index.ts` — stdio + rest pass `databaseUrl`.
- Tests: `tests/args.test.ts` (+4), `tests/config.test.ts` (+1), `tests/bootstrap.test.ts` (+7).

## The ticket-04 design decision (locked — do not relitigate)

The fixed URL reaches the tool handlers through an **in-memory synthetic config** on the ConfigManager (`ConfigManager.forFixedDatabase`), so the existing handler resolution path (`resolveDatabaseName` → `getConfig` → `pool.get`) works unchanged. The user explicitly chose this over threading the mode through `invokeTool`/every handler. **Ticket 05's REST/CLI enforcement should reuse this same principle** — the mode-aware catalog and the resolved mode are the single source; do not re-resolve the database per transport.

## Ticket 05 landmines (NOT yet investigated in depth — verify before implementing)

1. **The REST app is not mode-aware yet.** `createRestApp({ configManager, pool, token, version })` (see `src/rest.ts`) builds its tool list and invoke path from the **static registry** via `invokeTool`/`getHandler`. In mode it must answer `pg_db_*`/`get_url` with the unknown-tool 404 envelope and a `database` argument with the invalid-arguments 400 envelope. The mode (or the derived catalog) has to reach `createRestApp` — `buildCore` already returns `mode` in `ServerCore`, and `src/index.ts`'s rest branch is the wiring point.
2. **`invokeTool` validates against the static handler schema** (`z.object(handler.schema).parse(args)` in `src/invoke.ts`). In mode the `database` key is stripped from the catalog's schemas, so a `database` argument must be rejected as invalid — check how the 400 envelope (`Invalid arguments:` prefix → `classifyEnvelope` → `bad-request`) is produced and make the mode-aware schema the validation source.
3. **The CLI runner is not mode-aware yet.** `runTool`/`parseCliArgs` (see `src/cli.ts`) accept `--database`; in mode it must be a hard error with a clear message. The CLI path does not go through `buildCore` today — check how the CLI resolves its config/mode and wire the mode there.
4. **`GET /healthz` must report the mode** (no secrets). It currently returns version + database count (see `src/rest.ts`). The mode is already resolved in `ServerCore`; surface it.
5. **The mode-aware catalog is the single source** for both transports (spec, Implementation Decisions). `deriveToolCatalog(mode)` in `src/mode.ts` already produces the omitted-tools + stripped-`database` surface; REST and CLI should derive from it rather than the static registry.
6. **Do not build a stdio test harness** (carried). Ticket 05's tests extend the existing REST black-box (real sockets, `tests/rest.test.ts` / `tests/rest.integration.test.ts`) and CLI runner (`tests/cli.test.ts`) suites.

## Harness facts that cost time (carried + new)

- **There is no sub-agent/Task tool in this harness.** Run the `code-review` skill's two axes inline — Standards and Spec — and keep them separate. Fixed point for a branch review is `develop`; for a single ticket, review the uncommitted diff against `HEAD`.
- The `implement` skill lives at `.agents/skills/implement/SKILL.md` and is **not** in `available_skills` — read the file directly.
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking. Handoff files **are** tracked — keep committing them.
- **The MCP SDK keeps `_registeredTools` / `_registeredPrompts` private** — verify the MCP surface with a **throwaway** stdio smoke test, never a committed harness.
- **Watcher-skip is observable without a harness** via pooled-client identity (`pool.get(url)` returns the same client unless a reconcile evicted it).
- **`createMcpServer`'s prompt callback needs an explicit args type annotation** — the generic `ZodRawShape` degrades to an index-signature `any` and trips `noImplicitAny`.
- **`buildCore(cli: ModeCliArgs = {})`** now takes CLI mode inputs and returns `mode` in `ServerCore`. REST/CLI enforcement (ticket 05) consumes that `mode`.
- **`parseMainArgs` is at cyclomatic complexity 18** (pi-lens threshold 15, informational — the project has no lint script). It was already near the limit (cc 14) before the single-database flags; if it grows again, consider extracting the argv-filtering loop into a helper.

## Practices worth keeping

- **Mutation-test every new suite.** This session: 3 bugs for ticket 03, 5 for ticket 04, each isolating the right test(s).
- Red before green, one vertical slice at a time.
- A throwaway end-to-end smoke test (not committed) is cheap insurance that a tracer bullet works over the real transport.

## Mistakes from this session — do not repeat

- (Carried) A `write` call was truncated mid-file in an earlier session. Re-write the whole file rather than patching a partial one.
- A code comment initially claimed a boolean flag would "swallow a following flag's value" — inaccurate. Verify comment claims against the actual control flow.
- A smoke-test reader loop stopped at the wrong response count, making a prompt assertion read `null` — match the loop bound to the number of requests sent.

## Suggested skills

| Skill | When |
|---|---|
| `tdd` | Implementing tickets 05–06. The spec's Testing Decisions name the seams; use them rather than inventing new ones. |
| `code-review` | After each ticket. Run both axes inline — no sub-agents exist here. Fixed point for a branch review is `develop`. |
| `git-commit` | After each ticket lands. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry as each ticket resolves, so progress survives across sessions. |
| `completion-report` | When all six tickets close out (after 06). |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. |

## Deferred on purpose (do not "fix" outside its ticket)

- **REST + CLI enforcement + `/healthz` mode indicator** are ticket 05 (next).
- **User-facing docs** (README config schema, `--help`, the printed skill document) are ticket 06. The README's "Configuration Schema" section already omits `defaultDatabase` and `singleDatabase` (pre-existing gap) — ticket 06 should bring it current.
- **Startup config errors render with Bun's default stack trace**; the message itself is clear and matches how existing invalid-config errors render.

## Do not rediscover

The prior handoffs' "Context a fresh agent must not rediscover" sections still hold in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights.