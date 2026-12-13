# Handoff: Single-Database Mode — COMPLETE (Ticket 06 Landed); Next Is Completion Report + Branch Review/Merge

Date: 2026-12-13 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode`

Continues `handoff/2026-12-12-23-36-59-single-database-mode-ticket-05-landed.md`. **All six tickets of the single-database-mode feature are now resolved.** The design decisions, spec, ADR and glossary are still authoritative — **read `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`, not this file, for what the feature is.** This handoff only records what changed since and what the next session needs.

## State

- **Ticket 06 resolved and committed** on `single-database-mode` (the commit that also adds this handoff). Details in the ticket's `## Answer` section (`.scratch/single-database-mode/issues/06-docs.md`) and the `DEV_LOG.md` entry — not repeated here.
- Full suite: **215 pass / 0 fail** (unchanged from ticket 05 — ticket 06 is docs-only), `tsc --noEmit` clean, `bun run build` succeeds.
- **The feature is complete.** The branch is **7 commits ahead of `develop`** (tickets 01–06 + the spec/ADR/glossary docs commit). Nothing in the ticket set remains.

## What ticket 06 changed (orientation, not duplication)

- `src/index.ts` — `printMainHelp`: `--single-database` + `--database-url` in the Flags list, plus a "Single-database mode" section. `printSkill`: config schema now shows `defaultDatabase` + `singleDatabase`, plus a "## Single-Database Mode" section for agents.
- `README.md` — Features bullet; Configuration Schema JSON + Fields document `defaultDatabase` + `singleDatabase` (closing the pre-existing gap noted since ticket 02); a new "## Single-Database Mode" section.
- Pure documentation — no behavior change, no new tests.

## The ticket-06 scope decision (locked — do not relitigate)

**The user chose "document the mode only, keep help static."** The CLI `--help` tool list (`printHelp`/`printToolHelp` in `src/cli.ts`) stays on the **static registry**: in single-database mode it still lists the omitted `pg_db_*`/`get_url` tools. This is a **discovery-only** inconsistency — execution is enforced via `invokeTool` (the mode-aware catalog), so there is no security gap. Do NOT make CLI help mode-aware unless the user reopens it; it would require resolving the mode (a config load) on the help path with a defensive fallback for broken configs.

## What remains (the feature itself is done)

1. **Completion report** — the `completion-report` skill is the recommended capstone now that all six tickets are closed. It covers summary, context, objectives vs. outcome, approach, changes, results, lessons learned, and follow-ups; save it next to the spec (`.scratch/single-database-mode/`) or in `completion-report/`.
2. **Branch review + merge** — the handoff for ticket 04 noted the fixed point for a branch review is `develop`. A two-axis review of `git diff develop...HEAD` (Standards + Spec, run inline — no sub-agents in this harness) followed by a merge into `develop` is the natural close-out. Confirm with the user before merging.

## Harness facts that cost time (carried — all still hold)

- **There is no sub-agent/Task tool in this harness.** Run the `code-review` skill's two axes inline — Standards and Spec — and keep them separate. Fixed point for a branch review is `develop`; for a single ticket, review the uncommitted diff against `HEAD`.
- The `implement` and `handoff` skills live under `.agents/skills/` and are **not** in `available_skills` — read the files directly. The `handoff` skill says save to `$TMPDIR`, but **this repo tracks handoff files under `handoff/` — keep committing them there** (the task instruction overrides the skill default).
- `.agents/` and `skills-lock.json` are intentionally untracked. Do not commit them without asking.
- **The MCP SDK keeps `_registeredTools` / `_registeredPrompts` private** — verify the MCP surface with a **throwaway** stdio smoke test, never a committed harness.
- **Streamable HTTP MCP requires an `Accept: application/json, text/event-stream` header** on `initialize` (and subsequent requests); the `tools/list` response may be JSON **or** SSE-framed (`data: {...}` lines).
- **A spawned process's stderr needs a moment to drain** before asserting on it in a smoke test (~300 ms).
- **The project has no formatter/linter gate** — rely on `tsc --noEmit` (strict) and `bun test`. The ast-grep/pi-lens findings on `src/` are pre-existing informational hints; do not "fix" them outside their ticket.
- **`parseMainArgs` is at cyclomatic complexity 18** (pi-lens threshold 15, informational). If it grows again, extract the argv-filtering loop into a helper.

## Practices worth keeping

- **Mutation-test every new behavioral suite** (tickets 01–05 each did; ticket 06 was docs-only, so none was needed). Back up each file before mutating and verify restores with `diff` + a green test run.
- Red before green, one vertical slice at a time.
- A throwaway end-to-end smoke test (not committed) is cheap insurance that a tracer bullet works over the real transport.
- For docs tickets, **audit every documented claim against the code** before committing (ticket 06 did this — it caught nothing, but it is the discipline that keeps docs honest).

## Mistakes from recent sessions — do not repeat

- (Carried) A `write` call was truncated mid-file in an earlier session. Re-write the whole file rather than patching a partial one.
- A mutation-test helper restored from the wrong backup path, leaving a mutation in place until caught. Always verify restores.
- A smoke-test `initialize` request omitted the MCP-required `Accept` header and hung. Check the transport's protocol requirements first.

## Suggested skills

| Skill | When |
|---|---|
| `completion-report` | **Now — the feature is complete.** All six tickets are closed; write the structured capstone report. |
| `code-review` | For the branch close-out: review `git diff develop...HEAD` (both axes inline). |
| `git-commit` | For the completion report and/or the merge commit. Conventional commits with emoji, matching repo history. |
| `dev-log` | Append an entry when the completion report / merge lands. |
| `domain-modeling` / `grilling` | Only if the user reopens a design question. The design is locked; challenge changes against `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`. |

## Deferred on purpose (do not "fix" outside its ticket)

- **CLI help mode-awareness** — user-accepted limitation (see the locked decision above). Not a gap to close.
- **Startup config errors render with Bun's default stack trace** for stdio/rest (`buildCore`); the CLI renders them as a clean `Error: …` + exit 1. The message is clear either way.
- **`--database ""` (empty value) in mode is not rejected** — `parseCliArgs` treats an empty value as "not provided" (pre-existing parser semantics); the fixed database is used.

## Do not rediscover

The prior handoffs' "Context a fresh agent must not rediscover" sections still hold in full — the mode is a process property, precedence is CLI > env > config with `--database-url` beating everything, the watcher is deliberately off in mode, `get_url` is deliberately omitted, and `--database-url` is deliberately never persisted. Those are ADR-0001 decisions, not oversights. Additionally (ticket 05): the mode-aware catalog is the single source for the non-MCP transports, the `database` rejection is an explicit check (not Zod strictness), `/healthz` reports only the boolean (never the fixed database's name), and the CLI/HTTP branches deliberately reuse `buildConfigManager`/`confirmFixedDatabase` instead of `buildCore`.