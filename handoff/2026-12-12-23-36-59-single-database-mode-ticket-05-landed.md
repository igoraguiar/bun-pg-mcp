# Handoff: Single-Database Mode — Ticket 05 Landed (REST + CLI + HTTP enforcement), Next Is Ticket 06 (User-Facing Docs)

Date: 2026-12-12 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-12-22-52-50-single-database-mode-ticket-04-landed.md`. The design decisions, spec, ADR and glossary are still authoritative — **read `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`, not this file, for what the feature is.** This handoff only records what changed since and what the next session needs that no artifact captures.

## State

- **Ticket 05 resolved and committed** on `single-database-mode` (the commit that also adds this handoff). Details in the ticket's `## Answer` section (`.scratch/single-database-mode/issues/05-rest-cli-enforcement.md`) and the `DEV_LOG.md` entry — not repeated here.
- Full suite: **215 pass / 0 fail** (baseline before this session was 201), `tsc --noEmit` clean, `bun run build` succeeds.
- **Ticket 06 is the next frontier** (`.scratch/single-database-mode/issues/06-docs.md`), unblocked by 02/03/04 (all resolved). Agreed order was **02 → 03 → 04 → 05 → 06**; 06 is the last ticket. Claim it by setting its `Status:` line before starting.

## What ticket 05 changed (orientation, not duplication)

- `src/invoke.ts` — `InvocationDeps` gains `mode?: ResolvedMode`; `invokeTool` resolves the handler from the **mode-aware catalog** when a mode is present (omitted tools → `Tool X not found` → 404) and rejects a `database` argument explicitly in mode (→ `Invalid arguments: …` → 400). Absent mode = full static registry, unchanged.
- `src/rest.ts` — `RestDeps` gains `mode?`; `/api/tools` lists the mode-aware catalog; `/healthz` gains `singleDatabase: boolean` (always present).
- `src/cli.ts` — `runTool` takes `cli: ModeCliArgs`, resolves the mode, rejects `--database` in mode with a hard error, and honors `--database-url` via the shared `buildConfigManager`.
- `src/bootstrap.ts` — extracted `buildConfigManager(databaseUrl)` and `confirmFixedDatabase(mode, config)` from `buildCore` (now shared by the CLI runner and the HTTP branch).
- `src/index.ts` — rest passes `mode: core.mode`; cli passes mode inputs + renders `runTool` throws as `Error: …` + exit 1; **http** (user-approved scope addition) resolves the mode once at startup and passes it to each per-session `createMcpServer`.
- `src/handlers.ts` — `listToolCatalog(tools?)` gains an optional tools list.
- Tests: `tests/rest.test.ts` (+6), `tests/cli.test.ts` (+5), `tests/rest.integration.test.ts` (+3).

## The ticket-05 design decisions (locked — do not relitigate)

- **The mode reaches each transport as a resolved `ResolvedMode`, not a pre-derived catalog.** `invokeTool` derives the catalog internally from `deps.mode` (pure, deterministic, cheap). The mode-aware catalog (`deriveToolCatalog`) is the single source for tool lookup + argument validation on the non-MCP transports. Do not thread a catalog object through deps.
- **The `database` rejection is an explicit check in `invokeTool`, not a Zod schema change.** Zod's default object semantics silently strip unknown keys, so a stripped `database` would be accepted; the explicit `"database" in args` check in mode is what produces the 400. Do not make the mode-aware schema `.strict()` (that would reject *all* unknown keys, a behavior change beyond the spec).
- **`/healthz` reports `singleDatabase: boolean` (always present) and deliberately does NOT report the fixed database's name** — ADR-0001 treats the name as sensitive (the same reason `get_url` is omitted). Do not add the name or any URL fragment to healthz.
- **The CLI and HTTP branches reuse `buildConfigManager` + `confirmFixedDatabase` rather than `buildCore`.** `buildCore` starts the config watcher in mode-off, which would hang the one-shot CLI process (fs.watch keeps the event loop alive). Do not route the CLI through `buildCore`.
- **HTTP keeps its per-session instance model** (spec Out of Scope): the mode is resolved once at startup and passed to each per-session `createMcpServer`; only the fixed database's in-memory config is shared, and only when `--database-url` is used. Do not share the pool/configManager across sessions in mode-off.

## Ticket 06 landmines (NOT yet investigated — verify before implementing)

1. **CLI help is not mode-aware.** `printHelp`/`printToolHelp` (`src/cli.ts`) read the **static registry** (`listToolCatalog()` / `handlers.find`), so in mode `--help` lists the omitted `pg_db_*`/`get_url` tools and `--help pg_db_list` prints help for a tool that cannot be executed. This is a **discovery-only** inconsistency, not a security hole (execution is enforced via `invokeTool`). The spec's Implementation Decisions say "CLI help/runner … derive their surface from the mode-aware catalog" — the runner does, the help does not. **Ticket 06 must decide** whether to make help mode-aware; note that resolving the mode on the help path requires a config load, and `--help` should still work with a broken/missing config (resolve defensively, default to mode-off on error).
2. **The README "Configuration Schema" section omits `defaultDatabase` and `singleDatabase`** (pre-existing gap, noted since ticket 02). Ticket 06 should bring it current.
3. **The printed skill document (`printSkill` in `src/index.ts`) and the main help (`printMainHelp`)** do not yet describe the mode, the three declaration sources (config key / env var / CLI flag), their precedence (CLI > env > config), or `--database-url` — including the **argv-visibility caveat** (a URL in argv is visible via `ps`; the env var remains the safer secret channel). This is the core of ticket 06.
4. **Use the canonical glossary terms** — "single-database mode" and "fixed database" — in all docs and error messages; avoid "fixed connection mode" / "locked mode" (spec Further Notes, `GLOSSARY.md`).

## Harness facts that cost time (carried + new)

- **There is no sub-agent/Task tool in this harness.** Run the `code-review` skill's two axes inline — Standards and Spec — and keep them separate. Fixed point for a branch review is `develop`; for a single ticket, review the uncommitted diff against `HEAD`.
- The `implement` skill lives at `.agents/skills/implement/SKILL.md` and is **not** in `available_skills` — read the file directly. Same for `handoff` (`.agents/skills/handoff/SKILL.md`); note the handoff skill says save to `$TMPDIR`, but **this repo tracks handoff files under `handoff/` — keep committing them there** (the task instruction overrides the skill default).
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking.
- **The MCP SDK keeps `_registeredTools` / `_registeredPrompts` private** — verify the MCP surface with a **throwaway** stdio smoke test, never a committed harness.
- **NEW — Streamable HTTP MCP requires an `Accept: application/json, text/event-stream` header** on the `initialize` request (and subsequent ones); without it the server rejects the request and a smoke test hangs waiting for a session id. The `tools/list` response may be JSON **or** SSE-framed (`data: {...}` lines) — parse both.
- **NEW — a spawned process's stderr needs a moment to drain** before asserting on it in a smoke test (a `setTimeout` ~300 ms before reading the accumulated buffer); the startup log line is emitted at boot but the `data` events may not have flushed when the first assertion runs.
- **`createMcpServer`'s prompt callback needs an explicit args type annotation** — the generic `ZodRawShape` degrades to an index-signature `any` and trips `noImplicitAny`.
- **`buildCore(cli: ModeCliArgs = {})`** returns `mode` in `ServerCore`. REST/CLI/HTTP enforcement (ticket 05) consumes that `mode` / the shared `buildConfigManager` + `confirmFixedDatabase`.
- **`parseMainArgs` is at cyclomatic complexity 18** (pi-lens threshold 15, informational — the project has no lint script; `tsc --noEmit` is the gate). If it grows again, consider extracting the argv-filtering loop into a helper.
- **The project has no formatter/linter gate** — rely on `tsc --noEmit` (strict) and `bun test`. The ast-grep/pi-lens findings on `src/` are pre-existing informational hints (`any` in old code, `console.log` in help printers, non-null assertions); do not "fix" them outside their ticket.

## Practices worth keeping

- **Mutation-test every new suite.** This session: 6 bugs for ticket 05, each isolating the right test(s). Back up each file before mutating and restore from the backup (a wrong restore path once left a mutation in place — verify with `diff` against the backup and a green test run after restoring).
- Red before green, one vertical slice at a time.
- A throwaway end-to-end smoke test (not committed) is cheap insurance that a tracer bullet works over the real transport — this session it caught nothing for REST/CLI (already covered) but proved the HTTP wiring end-to-end.

## Mistakes from this session — do not repeat

- (Carried) A `write` call was truncated mid-file in an earlier session. Re-write the whole file rather than patching a partial one.
- A mutation-test helper restored from the wrong backup path (`/tmp/invoke.ts.bak` vs `/tmp/invoke.bak`), leaving a mutation in `src/invoke.ts` until caught. Always verify restores with `diff` + a test run.
- A smoke-test `initialize` request omitted the MCP-required `Accept` header, so the server never returned a session id and the test hung. Check the transport's protocol requirements before writing a smoke test.

## Suggested skills

| Skill | When |
|---|---|
| `tdd` | If ticket 06 adds any behavior (e.g. making CLI help mode-aware). Pure doc edits need no new tests, but a mode-aware help surface should be tested at the CLI runner seam. |
| `code-review` | After ticket 06. Run both axes inline — no sub-agents exist here. Fixed point for a branch review is `develop`. |
| `git-commit` | After ticket 06 lands. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry as ticket 06 resolves, so progress survives across sessions. |
| `completion-report` | **After ticket 06 — it is the last ticket.** All six close out the feature. |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. |

## Deferred on purpose (do not "fix" outside its ticket)

- **User-facing docs** (README config schema, `--help`, the printed skill document) are **ticket 06** — the last ticket. See landmine 1–4 above for the specific gaps.
- **CLI help mode-awareness** is folded into ticket 06 (landmine 1) — it is a docs/discovery concern, not a ticket-05 security gap.
- **Startup config errors render with Bun's default stack trace** for stdio/rest (`buildCore`); the CLI now renders them as a clean `Error: …` + exit 1 (ticket 05 side effect). The message itself is clear either way.
- **`--database ""` (empty value) in mode is not rejected** — `parseCliArgs` treats an empty value as "not provided" (pre-existing parser semantics); the fixed database is used. Out of scope unless the user reopens it.

## Do not rediscover

The prior handoffs' "Context a fresh agent must not rediscover" sections still hold in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights. Additionally (ticket 05): the mode-aware catalog is the single source for the non-MCP transports, the `database` rejection is an explicit check (not Zod strictness), `/healthz` reports only the boolean (never the fixed database's name), and the CLI/HTTP branches deliberately reuse `buildConfigManager`/`confirmFixedDatabase` instead of `buildCore`.