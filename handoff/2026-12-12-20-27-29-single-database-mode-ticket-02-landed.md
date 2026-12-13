# Handoff: Single-Database Mode — Ticket 02 Landed, Next Is Ticket 03 (Env + CLI Sources)

Date: 2026-12-12 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-12-10-07-54-single-database-mode-ticket-01-landed.md`. The design decisions, spec, ADR and glossary are still authoritative — **read `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`, not this file, for what the feature is.** This handoff only records what changed since and what the next session needs that no artifact captures.

## State

- **Ticket 02 resolved and committed** on `single-database-mode` (the commit that also adds this handoff). Details in the ticket's `## Answer` section (`.scratch/single-database-mode/issues/02-config-mode-stdio.md`) and the `DEV_LOG.md` entry — not repeated here.
- Full suite: **180 pass / 0 fail** (baseline before this session was 168), `tsc --noEmit` clean, `bun run build` succeeds.
- **Ticket 03 is the next frontier.** Tickets 03 and 04 are unblocked by 01; the agreed order is **02 → 03 → 04 → 05 → 06**. Claim 03 by setting its `Status:` line before starting.

## What ticket 02 changed (orientation, not duplication)

- `src/config.ts` — `ConfigSchema` gains `singleDatabase: z.boolean().optional()`; the `POSTGRES_URL` bootstrap also writes `defaultDatabase: "default"`.
- `src/bootstrap.ts` — `buildCore()` is now **async** and takes **no arguments**; it loads the config, resolves the mode with `resolveMode({}, {}, config)` (**config source only**), and in mode validates the fixed database (private `resolveFixedDatabase`), logs one stderr line, and skips the watcher. `ServerCore` now carries `mode`.
- `src/server.ts` — `createMcpServer` accepts a `mode` option (default off) and derives its surface from `deriveToolCatalog(mode)`; skips the watcher in mode.
- `src/index.ts` — stdio + rest branches `await buildCore()`.
- Tests: `tests/config.test.ts` (+3), `tests/bootstrap.test.ts` (rewritten async, temp `PG_MCP_CONFIG_PATH`), new `tests/server.test.ts`.

## Ticket 03 landmines (verified by reading the code, not yet written down anywhere)

1. **The resolution logic is already done — ticket 03 is pure wiring.** `resolveMode(cli, env, config)` in `src/mode.ts` already accepts CLI + env inputs and the full precedence matrix is already tested in `tests/mode.test.ts` (30 cases). Do **not** re-implement or re-test precedence; ticket 03 only threads the two new sources into the running server.
2. **`buildCore()` currently calls `resolveMode({}, {}, config)` with empty CLI and env.** Ticket 03 must change this to pass the parsed CLI flag and `process.env`. `buildCore` takes no arguments today, so its signature will change (likely `buildCore(cli: ModeCliArgs = {})`), which ripples into `src/index.ts` (stdio + rest) and `tests/bootstrap.test.ts`. Decide whether `buildCore` takes the CLI args or `index.ts` resolves the mode — `buildCore` is the natural home because it already loads the config (the third source).
3. **`ModeCliArgs` already exists** in `src/mode.ts` (`{ singleDatabase?: boolean; databaseUrl?: string }`). Reuse it; don't invent a parallel type. `databaseUrl` stays unused until ticket 04.
4. **The main-args parser (`src/args.ts`) does not yet know `--single-database`.** It filters argv through a `knownFlags` set, then runs `parseArgs` with `strict: false` (unknown flags are silently dropped). Adding the flag means: add it to `knownFlags`, add a `parseArgs` option, and extend the `MainArgs` type. Extend `tests/args.test.ts` for it (the spec's Testing Decisions name the main-args parser as the seam).
5. **Env falsy semantics are already locked** (`FALSY_ENV_VALUES` = `""`, `"0"`, `"false"`, trimmed + case-insensitive, in `src/mode.ts`). Ticket 03's "explicit falsy disables, overriding a config `true`" is already satisfied by `resolveMode` — verify the wiring surfaces it, don't rebuild it.
6. **Do not build a stdio test harness** (carried from ticket 02). Ticket 03's tests belong at the main-args parser seam and the bootstrap seam (temp config files), plus the existing pure-module precedence suite.

## Harness facts that cost time (carried + new)

- **There is no sub-agent/Task tool in this harness.** The `code-review` skill mandates "parallel sub-agents"; run both axes inline instead — Standards and Spec — and keep them separate (do not merge or rerank across axes). Fixed point for a branch review is `develop`; for a single ticket, review the uncommitted diff against `HEAD`.
- The `implement` skill lives at `.agents/skills/implement/SKILL.md` and is **not** in the harness's `available_skills` list — read the file directly.
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking.
- **Handoff files are tracked artifacts** (nine are committed). The previous session left its own handoff untracked; this session commits it. Keep committing handoffs.
- **The MCP SDK keeps `_registeredTools` / `_registeredPrompts` private** — there is no public introspection of a server's tool surface. Verify the MCP surface with a **throwaway** stdio smoke test (spawn `bun run src/index.ts --mode stdio` with `PG_MCP_CONFIG_PATH` set, write `initialize` / `notifications/initialized` / `tools/list` / `prompts/list` as newline-delimited JSON-RPC to stdin, parse stdout), never a committed harness.
- **Watcher-skip is observable without a harness** via pooled-client identity: `pool.get(url)` returns the *same* `SQL` client unless a reconcile evicted it. Start the server, `get(url)`, mutate the config file, wait past the 100 ms debounce, and assert identity is preserved (mode on) or changed (mode off, polled). This is how `tests/bootstrap.test.ts` and `tests/server.test.ts` prove "watcher not started."
- **`createMcpServer`'s prompt callback needs an explicit args type annotation** (`{ schema?: string; tables?: string; database?: string }`): passing the generic `ZodRawShape` from `deriveToolCatalog` degrades the inferred args to an index-signature `any`, which trips `noImplicitAny` under strict mode.

## Practices worth keeping

- **Mutation-test every new suite.** Introduce deliberate bugs, confirm each turns the expected test(s) red, then restore. This session: 7 bugs across config/bootstrap/server, each isolating the right test(s) — no vacuous tests.
- Red before green, one vertical slice at a time.
- A throwaway end-to-end smoke test (not committed) is cheap insurance that a tracer bullet actually works over the real transport.

## Mistakes from this session — do not repeat

- (Carried) A `write` call was truncated mid-file in an earlier session. Re-write the whole file rather than patching a partial one.
- An inline `import("./config.js").Config` type annotation was used first and then cleaned up to a top-level `type Config` import — prefer the top-level import.

## Suggested skills

| Skill | When |
|---|---|
| `tdd` | Implementing tickets 03–06. The spec's Testing Decisions name the seams; use them rather than inventing new ones. |
| `code-review` | After each ticket. Run both axes inline — no sub-agents exist here. Fixed point for a branch review is `develop`. |
| `git-commit` | After each ticket lands. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry as each ticket resolves, so progress survives across sessions. |
| `completion-report` | When all six tickets close out. |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. |

## Deferred on purpose (do not "fix" in ticket 03)

- **HTTP + REST still serve the full tool surface in mode** until ticket 05 (REST/CLI enforcement + `/healthz` mode indicator). `buildCore` already validates + logs + skips the watcher for rest mode, but `createRestApp`/HTTP MCP are not mode-aware yet — that is ticket 05's job, and the per-session HTTP instance model is out of scope to refactor early.
- **User-facing docs** (README config schema, `--help`, the printed skill document) are ticket 06. Note: the README's "Configuration Schema" section already omits `defaultDatabase` (pre-existing gap) — ticket 06 should bring it current.
- **Startup config errors render with Bun's default stack trace** (e.g. a missing `defaultDatabase`). The message itself is clear and actionable, and this matches how existing invalid-config errors render; suppressing it would be a cosmetic change beyond the ticket.

## Do not rediscover

The prior handoffs' "Context a fresh agent must not rediscover" sections still hold in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights.