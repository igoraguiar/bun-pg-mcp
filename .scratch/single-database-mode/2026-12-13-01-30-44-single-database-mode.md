# Completion Report - Single-database mode: serve exactly one fixed database across all four transports

| | |
|---|---|
| **Date** | 2026-12-13 01:30 |
| **Branch** | `single-database-mode` |
| **Commit range** | `develop..HEAD` (8 commits) |
| **Scope** | Single-database mode feature — `src/mode.ts` + bootstrap/invoke/rest/cli/server/args/config/index wiring across all transports |
| **Status** | Shipped (branch complete and reviewed; merge into `develop` is the final step) |

## 1. Summary

pg-mcp gained an explicit **single-database mode** that serves exactly one **fixed database** and omits the database-management surface (`pg_db_*` tools and `get_url`) along with every tool's `database` parameter. The mode can be declared three ways with a locked precedence (CLI > env > config), and a runtime-only `--database-url` argument implies the mode and wins over every other declaration. It applies uniformly across all four transports (stdio, HTTP, REST, CLI), disables the config auto-reload watcher, and is surfaced in the startup log and `GET /healthz`. The feature was built ticket-by-ticket (six tickets) test-first at pre-agreed seams, mutation-tested, and reviewed; the full suite stands at 215 pass / 0 fail with `tsc --noEmit` clean and a successful build.

## 2. Context / background

pg-mcp is frequently deployed as a locked-down service for a single PostgreSQL database — a hosted MCP endpoint, a CI helper, or a read-only inspector handed to an AI assistant. Before this work the tool surface was wrong in that setting: the `pg_db_*` tools let the client add, remove, or repoint databases (defeating the lockdown), every tool exposed a `database` parameter the client could not meaningfully use, and `get_url` leaked host and database name even after credential redaction. There was no supported way to say "serve exactly one database and nothing else." The work was framed by a spec, a glossary, and an ADR that locked the design decisions up front (rejected alternatives included implicit single-db detection, fail-fast on multiple databases, keeping the watcher, keeping `get_url`, and persisting the URL).

### 2.1 Documents

| Document | Role |
|---|---|
| `.scratch/single-database-mode/spec.md` | Authoritative requirements (problem, solution, 30 user stories, implementation + testing decisions) |
| `GLOSSARY.md` | Canonical terminology (single-database mode, fixed database) |
| `docs/adr/0001-single-database-mode.md` | Binding architectural decisions + rejected alternatives |
| `.scratch/single-database-mode/issues/01..06-*.md` | The six implementation tickets, each with a `## Answer` recording what landed |
| `handoff/*.md` | Cross-session context (design locks, harness facts, landmines) |
| `DEV_LOG.md` | Timestamped per-ticket accomplishments |

## 3. Objectives

| Objective | Status | Notes |
|---|---|---|
| Declare the mode three ways with precedence CLI > env > config | Met | `resolveMode` in `src/mode.ts`; 30-case precedence matrix in `tests/mode.test.ts` |
| `--database-url` implies the mode, wins over everything, runtime-only | Met | Validated at startup, presented via in-memory config, never persisted |
| Omit `pg_db_*` + `get_url`, strip `database` param, drop `gen_types` database arg | Met | `deriveToolCatalog`; MCP surface verified by throwaway stdio smoke |
| Refuse to start when `defaultDatabase` is unset/missing | Met | `resolveFixedDatabase`; fails loudly at startup |
| Disable the config watcher in mode (all transports) | Met | buildCore, createMcpServer, runTool |
| Enforce the lockdown on REST (404/400) and CLI (hard error) | Met | Mode-aware `invokeTool`; REST black-box + CLI runner tests |
| `/healthz` reports the mode without secrets | Met | `singleDatabase` boolean; fixed database name deliberately not reported |
| Apply uniformly across stdio, HTTP, REST, CLI | Met | HTTP wiring was a user-approved scope addition |
| User-facing docs (main help, skill document, README) | Met | Ticket 06; canonical glossary terms |
| CLI `--help` tool list mode-aware | Deferred | User chose "document the mode only, keep help static" — discovery-only; execution enforced |

## 4. Approach

The feature was built as a pure foundation module plus thin per-transport wiring, ticket-by-ticket (01 foundation → 02 config/stdio → 03 env/CLI → 04 database-url → 05 REST/CLI/HTTP enforcement → 06 docs), red-green at pre-agreed seams.

### Decisions

- **One pure mode module (`src/mode.ts`)** — `resolveMode` and `deriveToolCatalog` are I/O-free, so the trickiest rules (precedence, catalog derivation) are tested once at the highest seam; every transport consumes them.
- **The mode reaches each transport as a resolved `ResolvedMode`** — not a pre-derived catalog threaded through every call; `invokeTool` derives the catalog internally from `deps.mode`.
- **The mode-aware catalog is the single source** for tool lookup + argument validation on the non-MCP transports, so REST and CLI cannot drift from MCP.
- **The fixed URL reaches handlers through an in-memory synthetic config** (`ConfigManager.forFixedDatabase`) — the user explicitly chose this over threading the mode through `invokeTool`/every handler, so the existing resolution path (`resolveDatabaseName → getConfig → pool.get`) works unchanged.
- **The `database` rejection is an explicit check in `invokeTool`**, not a Zod `.strict()` schema — Zod would silently strip the key, and `.strict()` would reject all unknown keys (a behavior change beyond the spec).
- **CLI/HTTP reuse `buildConfigManager` + `confirmFixedDatabase`** rather than `buildCore` — `buildCore` starts the watcher in mode-off, which would hang the one-shot CLI process.
- **HTTP keeps its per-session instance model** — the mode is resolved once at startup and passed to each per-session `createMcpServer`; only the fixed database's in-memory config is shared (when `--database-url` is used).

### Alternatives considered

- **Implicit mode when exactly one database is configured** — rejected (ADR-0001): the tool surface would depend on config contents and could change mid-session.
- **Fail fast when multiple databases are configured** — rejected in favor of requiring `defaultDatabase` to name an existing entry; extra entries stay configured but unreachable.
- **Keep the config watcher active in mode** — rejected: the mode is a lockdown guarantee, so config changes require a restart.
- **Keep `get_url` available** — rejected: even redacted, it leaks host/dbname.
- **Persist `--database-url` into the config file** — rejected: a CLI flag silently mutating user config is surprising.
- **Thread the mode through `invokeTool`/every handler** (vs. the in-memory config) — rejected as a larger, riskier diff (user decision, ticket 04).
- **Make CLI `--help` mode-aware** — deferred by user decision (ticket 06): discovery-only inconsistency; execution is enforced.

## 5. Changes

### Source

- `src/mode.ts` (new) — pure `resolveMode` (precedence CLI > env > config, `--database-url` wins) + `deriveToolCatalog` (omit `pg_db_*`/`get_url`, strip `database`, drop the `gen_types` database arg).
- `src/config.ts` — `singleDatabase` config key (optional); `ConfigManager` in-memory `fixedConfig` + `forFixedDatabase` factory; POSTGRES_URL bootstrap writes `defaultDatabase`.
- `src/args.ts` — `--single-database` (boolean) + `--database-url` (string) main-parser flags; `booleanFlags` set.
- `src/bootstrap.ts` — async `buildCore(cli)` resolves the mode, validates the fixed database, logs the startup line, skips the watcher in mode; extracted `buildConfigManager` + `confirmFixedDatabase`; `validateDatabaseUrl`, `createFixedDatabaseConfig`, `databaseNameFromUrl`, `resolveFixedDatabase`.
- `src/invoke.ts` — `InvocationDeps.mode`; mode-aware handler lookup + explicit `database` rejection.
- `src/rest.ts` — `RestDeps.mode`; `/api/tools` lists the mode-aware catalog; `/healthz` gains `singleDatabase`.
- `src/cli.ts` — `runTool` resolves the mode, rejects `--database` in mode, honors `--database-url`.
- `src/server.ts` — `createMcpServer` accepts `mode`, derives the surface from the catalog, skips the watcher in mode.
- `src/index.ts` — wires the mode through the stdio/rest/cli/http branches; main help + skill document describe the mode.
- `src/handlers.ts` — `listToolCatalog(tools?)` optional tools list.

### Tests

- `tests/mode.test.ts` (new, 30 cases) — full precedence matrix + catalog derivation for both modes.
- `tests/args.test.ts` (+9) — `--single-database`, `--database-url`, unknown-flag tolerance.
- `tests/config.test.ts` (+4) — `singleDatabase` validation, bootstrap `defaultDatabase`, fixed config wins.
- `tests/bootstrap.test.ts` (+~40) — mode resolution, startup failures, log line, watcher-not-started, `--database-url`.
- `tests/server.test.ts` (new) — createMcpServer watcher skip + off-mode control.
- `tests/rest.test.ts` (+6) — REST mode enforcement black-box over real sockets.
- `tests/cli.test.ts` (+5) — CLI runner mode rejection.
- `tests/rest.integration.test.ts` (+3) — live-DB fixed-db invoke, read-only unchanged, redaction.

### Documentation

- `.scratch/single-database-mode/spec.md`, `GLOSSARY.md`, `docs/adr/0001-single-database-mode.md`, `issues/01..06` — design + tickets.
- `README.md` — Single-Database Mode section; config schema documents `defaultDatabase` + `singleDatabase`.
- `DEV_LOG.md`, `handoff/*.md` — per-ticket log + cross-session context.

## 6. Results

| Metric | Before | After |
|---|---|---|
| Test suite | 138 pass (develop baseline) | 215 pass / 0 fail |
| Locked-down tool surface | not supported | 8 inspection tools, no `database` param |
| Transports enforcing the mode | 0 | 4 (stdio, http, rest, cli) |
| `tsc --noEmit` / `bun run build` | clean / succeeds | clean / succeeds |

The feature is complete on the branch and reviewed (two-axis branch review: 0 hard standards violations, faithful to the spec, 1 trivial style fix applied). The merge into `develop` is the final step. Remaining live risk: the pre-existing double-`startWatching` in mode-off stdio/rest (orphaned `fs.watch`, mitigated by the shared debounce timer + `process.exit`) — see Follow-ups.

## 7. Lessons learned

### Keep

- **Pure foundation module first** — `resolveMode`/`deriveToolCatalog` as I/O-free functions made the trickiest rules testable once at the highest seam; every transport then became thin wiring.
- **Mutation-test every new suite** — each ticket's deliberate bugs (3–7 per ticket) isolated the right tests, proving the suites had teeth.
- **Red-green at pre-agreed seams** — the spec's Testing Decisions named the seams; sticking to them avoided inventing new ones.
- **Throwaway smoke tests over real transports** — cheap insurance that a tracer bullet works end-to-end (stdio, HTTP) without committing a harness.
- **Handoffs between sessions** — design locks, harness facts, and landmines survived context resets.

### Change

- **The double-`startWatching` (buildCore + createMcpServer) predates this feature** and was only noticed during the branch review; a watcher-ownership test or a single watcher site would have caught it earlier.
- **`validateDatabaseUrl` is protocol-level only** — a completeness check (host present) would fail faster on more typos.
- **CLI help mode-awareness was a late discovery** — the spec's "CLI help/runner derive from the catalog" line should have been flagged as a decision point when the spec was written, not at ticket 06.

## 8. Follow-ups

- [ ] **Pre-existing double-`startWatching` in mode-off stdio/rest** — `buildCore` and `createMcpServer` both call `startWatching` on the same manager; the second `stopWatching` runs before the first watch is created, orphaning one `fs.watch`. Mitigated (debounce coalesces; `process.exit` forces exit). Pre-existing since `develop`. — unassigned (follow-up ticket suggested).
- [ ] **CLI `--help` mode-awareness** — user-accepted limitation (discovery-only). Revisit only if the user reopens it. — unassigned.
- [ ] **`validateDatabaseUrl` completeness** — consider checking host presence. — unassigned.
- [ ] **Merge `single-database-mode` into `develop`** — the final step of this work. — this session.