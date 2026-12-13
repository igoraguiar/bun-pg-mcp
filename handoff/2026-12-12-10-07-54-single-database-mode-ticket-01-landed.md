# Handoff: Single-Database Mode — Ticket 01 Landed, Ticket 02 Claimed (No Code Yet)

Date: 2026-12-12 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-11-12-31-56-single-database-mode-design-and-tickets.md`. That document's design decisions, the spec, the ADR and the glossary are all still authoritative — **read those, not this file, for what the feature is.** This handoff only records what changed since, and what the next session needs that no artifact captures.

## State

- **Ticket 01 resolved and committed** (`394f358`). `src/mode.ts` + `tests/mode.test.ts` (30 cases). Details in the ticket's `## Answer` section and the `DEV_LOG.md` entry — not repeated here.
- **Ticket 02 claimed, zero code written.** The only change is its `Status:` line, currently **uncommitted**. Everything else in the working tree is clean.
- Full suite: **168 pass / 0 fail**, `tsc --noEmit` clean. (Baseline before this session was 138.)
- Tickets 03 and 04 are unblocked by 01, but the agreed order is the listed order: **02 → 03 → 04 → 05 → 06**.

## Working agreement for this run

Per ticket, in order: understand → implement via the `tdd` skill → review via the `code-review` skill → fix review findings → update docs → commit via the `git-commit` skill → next ticket. Claim each ticket by setting its `Status:` line before starting; resolve by checking the boxes, setting `Status: resolved`, and appending an `## Answer` section.

## Harness facts that cost time this session

- **There is no sub-agent/Task tool in this harness.** The `code-review` skill mandates "parallel sub-agents"; that step is not executable literally. Run both axes inline instead — Standards and Spec — and keep them separate: do not merge or rerank findings across axes, because the separation exists to stop one axis masking the other.
- A `tool_search` for sub-agents returned `mcp__donsetch__web_fetch`, an unrelated web-fetch tool. That is an **inconclusive** result, not proof of absence. Don't state tool absence as fact on that evidence.
- The `implement` skill lives at `.agents/skills/implement/SKILL.md`. It is **not** in the harness's `available_skills` list, so it will not auto-surface — read the file directly.
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking.

## Ticket 02 landmines (verified by reading the code, not yet written down anywhere)

1. **Two watchers, not one.** `src/bootstrap.ts:21` (`buildCore`) and `src/server.ts:71` (`createMcpServer`) *both* call `configManager.startWatching()`. `startWatching` calls `stopWatching()` first, so this is replacement rather than accumulation — no leak today, but it is redundant. **Both sites must skip watching in single-database mode**, or the lockdown has a hole.
2. **`buildCore()` is synchronous.** Mode resolution needs the loaded config (config is one of the four declaration sources), so `buildCore` must become async. `tests/bootstrap.test.ts` calls it synchronously and will need updating.
3. **`buildCore()` constructs `new ConfigManager()` with no path**, which resolves via `resolveConfigPath()` → `PG_MCP_CONFIG_PATH`. Tests must point that at a temp path, otherwise `loadConfig()` takes its bootstrap branch and **writes `~/.config/pg-mcp/config.json` as a side effect**.
4. **Prefer `singleDatabase: z.boolean().optional()` over `.default(false)`.** A Zod default makes the field *required* in the inferred `Config` type, and `tests/config.test.ts` contains **16** `: Config = {` literals that would then fail `tsc`. The spec's "default false" is already satisfied semantically — `resolveMode` treats an absent key as false.
5. **HTTP mode calls `createMcpServer()` with no arguments**, building a fresh ConfigManager + SqlPool per session. The spec places HTTP uniformity in ticket 05 and lists "changing the MCP-http per-session instance model" as out of scope — don't refactor it early.
6. **Do not build a stdio test harness.** The spec's Testing Decisions already answer this: no behavioural tests for stdio/http beyond regression runs; the MCP surface is covered through the shared catalog derivation. Ticket 02's tests belong at the ConfigManager seam (temp config files) and the bootstrap seam.

## Practices worth keeping

- **Mutation-test every new suite.** Introduce two or three deliberate bugs, confirm each turns *exactly one* test red, then restore. This session it proved the ticket-01 suite had teeth and caught a test that would otherwise have passed vacuously.
- Red before green, one vertical slice at a time.

## Mistakes from this session — do not repeat

- A `write` call was truncated mid-file (stray `<` at the end). Re-write the whole file rather than patching a partial one.
- An assertion claimed every tool schema carries `database` in off-mode. False: `pg_db_list` and `pg_db_reload` have `schema: {}`. Compare against the registry's actual per-tool key sets instead of asserting a universal property.
- Reasoning stalled for several turns repeating "calling now" without emitting a tool call. Emit the call.

## Suggested skills

| Skill | When |
|---|---|
| `tdd` | Implementing tickets 02–06. The spec's Testing Decisions name the seams; use them rather than inventing new ones. |
| `code-review` | After each ticket. Run both axes inline — no sub-agents exist here. Fixed point for the branch review is `develop`. |
| `git-commit` | After each ticket lands. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry as each ticket resolves, so progress survives across sessions. |
| `completion-report` | When all six tickets close out. |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. |

## Do not rediscover

The prior handoff's "Context a fresh agent must not rediscover" section still holds in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights.