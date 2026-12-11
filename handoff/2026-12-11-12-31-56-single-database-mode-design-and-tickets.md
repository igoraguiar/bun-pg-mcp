# Handoff: Single-Database Mode — Design Locked, Spec + Tickets Published, Ready for Ticket 01

Date: 2026-12-11 · Project: `/home/igor/ssd/projects/bun/pg-mcp` · Branch: `single-database-mode` (from `develop`)

This session took the idea "add a fixed connection mode where `pg_db_*` tools are omitted and only one default database is available" through a full grilling session into a locked design, then produced the domain docs, spec, and ticket breakdown. **No implementation code exists yet.** The next session starts at ticket 01.

## What was done this session

1. **Grilled the design** (grilling skill, one question at a time via the ask tool) until the frontier was empty. Every decision below is recorded in the artifacts — do not re-litigate them:
   - Canonical terms: **single-database mode** / **fixed database** → `GLOSSARY.md` (created this session).
   - Decision + rejected alternatives (implicit single-db detection, fail-fast on multi-db, keeping the watcher, keeping `get_url`, persisting the URL) → `docs/adr/0001-single-database-mode.md`.
   - Full spec with 30 user stories, implementation/testing decisions, out-of-scope → `.scratch/single-database-mode/spec.md` (`Status: ready-for-agent`).
   - Six tracer-bullet tickets with blocking edges → `.scratch/single-database-mode/issues/01..06`.
2. **Committed** everything on branch `single-database-mode` (commit "📝 docs: Add single-database mode spec, tickets, glossary and ADR" — the only commit on the branch beyond `develop`).

## Where things stand

- Working tree clean except two intentionally-untracked agent-tooling paths: `.agents/` and `skills-lock.json` (left untracked on purpose; ask the user before committing them).
- Full test suite was green before this session (docs-only change since).
- **Frontier: ticket 01 only** — the pure mode module (`resolveMode` + `deriveToolCatalog`). Tickets 02/03/04 unblock after 01; 05 after 02; 06 after 02+03+04. Dependency graph is in each ticket's "Blocked by" line.

## Suggested next actions for a fresh agent

1. **Implement ticket 01** (`.scratch/single-database-mode/issues/01-foundation-mode-module.md`): the pure, I/O-free mode-resolution + catalog-derivation module with the full precedence matrix unit-tested. It is the keystone every transport consumes.
2. Work the frontier top-to-bottom after that; claim each ticket by setting its `Status:` line per `docs/agents/issue-tracker.md` conventions.
3. The confirmed test seams (user-approved) are listed in the spec's Testing Decisions: one new pure-module seam + extensions to the existing args / ConfigManager / REST-black-box / CLI suites. Prefer these over inventing new seams.
4. Respect the ADR's rejected alternatives — a future reader may be tempted to "simplify" (e.g. re-enable the watcher in mode, or keep `get_url`); that was deliberate.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Implementing ticket 01 and the rest — the repo has a tdd skill and the spec's Testing Decisions name the seams |
| `git-commit` | After each ticket lands (conventional commits with emoji, per repo history) |
| `dev-log` | Append an entry as each ticket resolves so progress survives across sessions |
| `code-review` | Before merging the branch (review since `develop`) |
| `completion-report` | When all six tickets close out |
| `grilling` / `domain-modeling` | Only if the user reopens a design question — the current design is locked; challenge changes against `GLOSSARY.md` and ADR-0001 |

## Context a fresh agent must not rediscover

- **The mode is a process property, not per-transport.** All four transports (stdio, HTTP, REST, CLI) derive their tool surface from the same mode-aware catalog; the static handler registry remains the source of truth for full-mode behavior.
- **Precedence is CLI > env > config, and `--database-url` beats everything** — including an explicit `PG_MCP_SINGLE_DATABASE=false`. Env falsy values (`false`, `0`, empty) disable; anything else enables.
- **`defaultDatabase` is always required in mode** (even with a single configured database), unless `--database-url` supplies the fixed database (then TTL defaults to 60000 and the requirement is waived). The `POSTGRES_URL` bootstrap must also write `defaultDatabase: "default"`.
- **The config watcher is disabled in mode** — restart is the only way to change the fixed database. This is deliberate (ADR-0001), not an oversight.
- **`get_url` is omitted in mode** even though it redacts credentials — deliberate lockdown decision.
- **`--database-url` is runtime-only** and never persisted; argv credential visibility (`ps`) is documented, not prevented.
- Existing code landmarks (for orientation, not duplication): the static tool registry and `listToolCatalog` live in the handlers module; the shared invocation envelope/classification lives in the invoke module; `buildCore` wires the config watcher today and must skip it in mode; the main-args parser is the place for the two new flags.
- No secrets, tokens, or PII appear in any artifact from this session.