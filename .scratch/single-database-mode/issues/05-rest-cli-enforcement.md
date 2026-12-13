# 05: REST + CLI transport enforcement + healthz

**What to build:** The lockdown holds on every non-MCP transport, not just stdio. On REST, invoking `pg_db_*` or `get_url` is answered as an unknown tool (404), and passing a `database` argument is rejected as invalid arguments (400). On the CLI, passing `--database` in single-database mode is a hard error with a clear message. `GET /healthz` reports the mode so orchestrators can verify the lockdown without secrets. The mode applies uniformly across stdio, HTTP, REST, and CLI — there is no transport through which the lockdown can be bypassed.

**Blocked by:** 02 — Config-declared single-database mode, end-to-end over stdio MCP

**Status:** resolved

- [x] REST `/api/invoke` answers `pg_db_*` and `get_url` with the unknown-tool 404 envelope in single-database mode.
- [x] REST `/api/invoke` rejects a `database` argument with the invalid-arguments 400 envelope in single-database mode.
- [x] CLI `--database` passed in single-database mode fails with a clear error.
- [x] `GET /healthz` reports the mode (no secrets) in single-database mode.
- [x] A successful invoke against the fixed database works over REST, and read-only query enforcement is unchanged.
- [x] Tests extend the existing REST black-box (real sockets) and CLI runner suites; the mode-aware catalog is the single source for both transports.

## Answer

Resolved on branch `single-database-mode`. The lockdown now holds on every transport: REST, CLI, and (user-approved scope addition) the HTTP MCP transport. Design authority stays in `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md` — not repeated here.

**Design** — the mode reaches each transport as a resolved `ResolvedMode`, and the mode-aware catalog (`deriveToolCatalog`) is the single source for tool lookup and argument validation on the non-MCP transports:

- `src/invoke.ts` — `InvocationDeps` gains `mode?: ResolvedMode`. `invokeTool` looks the handler up in the mode-aware catalog when a mode is present (omitted tools are simply absent → answered `Tool X not found` → 404), and rejects a `database` argument explicitly in mode (Zod would silently strip it) with `Invalid arguments: single-database mode does not accept a 'database' argument` → 400. Absent mode = the full static registry, byte-for-byte unchanged.
- `src/rest.ts` — `RestDeps` gains `mode?`. `/api/tools` lists the mode-aware catalog; `/healthz` gains `singleDatabase: boolean` (always present; the fixed database's name is deliberately NOT reported — ADR-0001 treats it as sensitive, the same reason `get_url` is omitted). The invoke path flows `deps.mode` into `invokeTool`.
- `src/cli.ts` — `runTool` takes `cli: ModeCliArgs`, resolves the mode (CLI + env + config), and in mode rejects a `database` argument with a hard error before executing. `--database-url` presents its fixed database through an in-memory config (via the shared `buildConfigManager`) exactly as the long-lived transports do — so the URL is never silently ignored.
- `src/bootstrap.ts` — extracted `buildConfigManager(databaseUrl)` and `confirmFixedDatabase(mode, config)` from `buildCore` so the CLI runner and the HTTP branch reuse the fixed-database presentation + validation + startup log line without duplicating `buildCore` (which would start a watcher and hang the one-shot CLI).
- `src/index.ts` — rest branch passes `mode: core.mode`; cli branch passes the mode inputs and renders `runTool` throws as a clear `Error: ...` + exit 1 (no stack); **http branch** (user-approved addition) resolves the mode once at startup and passes it to each per-session `createMcpServer` — the per-session instance model is unchanged, only the fixed database's in-memory config is shared when `--database-url` is used.
- `src/handlers.ts` — `listToolCatalog(tools?)` gains an optional tools list (defaults to the static registry) so REST can list the mode-aware catalog from the same helper CLI help uses.

**Verification** — full suite **215 pass / 0 fail** (baseline 201, +14), `tsc --noEmit` clean, `bun run build` succeeds. New tests at the spec's agreed seams only: `tests/rest.test.ts` (+6, black-box over real sockets), `tests/cli.test.ts` (+5, runner seam), `tests/rest.integration.test.ts` (+3, live-DB: fixed-db SELECT succeeds, READ ONLY unchanged, `database` arg → 400, redaction holds). Every new suite mutation-tested — 6 deliberate bugs (drop database rejection; static-registry lookup; healthz drops mode; cli drops rejection; catalog ignores tools arg; buildConfigManager ignores url), each turned exactly the expected test(s) red. Throwaway smoke tests (not committed, per the spec's "no behavioral tests for http"): HTTP `--database-url` → 8 inspection tools, no `pg_db_*`/`get_url`, no `database` params, startup log with no credential leak; CLI `--database` → clear error + exit 1; CLI `--database-url` → fixed database presented (connection error proves resolution proceeded).

**Deferred (by ticket order, not oversight)**

- **CLI help is not mode-aware yet.** The spec's Implementation Decisions say "CLI help/runner ... derive their surface from the mode-aware catalog"; the runner does, but `printHelp`/`printToolHelp` still read the static registry, so in mode `--help` lists omitted tools. The handoff defers `--help`/docs to ticket 06, and making help mode-aware requires resolving the mode (a config load) on the help path — ticket 06 should decide that. Not a security hole: execution is enforced; help is discovery-only.
- User-facing docs (README config schema, `--help`, skill document) are ticket 06.
- `--database ""` (empty value) in mode is not rejected — `parseCliArgs` treats an empty value as "not provided" (pre-existing parser semantics); the fixed database is used.
- HTTP mode-off now loads the config at startup (to resolve the mode) rather than at first session — consistent with stdio/rest, which already do this via `buildCore`. Tool surface and behavior are unchanged.