# 02: Config-declared single-database mode, end-to-end over stdio MCP

**What to build:** The first end-to-end tracer bullet. An operator sets `singleDatabase: true` and a valid `defaultDatabase` in the config file; starting the stdio MCP server then exposes only the inspection/query tools bound to the fixed database. The `pg_db_*` tools and `get_url` are absent from the tool list, no tool carries a `database` parameter, and the `gen_types` prompt has no `database` argument. If `defaultDatabase` is unset or names a missing entry, the server refuses to start with a clear error. On successful start, one log line names the mode and the fixed database. The config auto-reload watcher is not started in this mode. The `POSTGRES_URL` bootstrap (no config file present) also writes `defaultDatabase` so env-var-only setups work.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** resolved

- [x] The config schema accepts an optional `singleDatabase` boolean (default false), Zod-validated like every other key.
- [x] With `singleDatabase: true` and a valid `defaultDatabase`, the stdio server's tool list omits `pg_db_*` and `get_url`, and no tool schema exposes `database`.
- [x] The `gen_types` prompt no longer accepts a `database` argument in this mode.
- [x] Startup fails with a clear error when `defaultDatabase` is unset or names a missing entry, even if exactly one database is configured.
- [x] A single startup log line names the mode and the fixed database (credentials redacted if a URL is involved).
- [x] The config auto-reload watcher is not started in single-database mode.
- [x] The `POSTGRES_URL` bootstrap writes `defaultDatabase: "default"` alongside the generated database entry.
- [x] Tests use the existing ConfigManager seam (temp config files) and the shared catalog derivation; multi-database behavior with the mode off is unchanged.

## Answer

Resolved on branch `single-database-mode`. The first end-to-end tracer bullet: a config-declared `singleDatabase: true` + valid `defaultDatabase` now locks the stdio MCP server down to the inspection/query tools bound to the fixed database. Design authority stays in `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md` — not repeated here.

**Changes**

- `src/config.ts` — `ConfigSchema` gains `singleDatabase: z.boolean().optional()`. Optional rather than `.default(false)`: a Zod default would make the key required in the inferred `Config` type and break the 16 `: Config = {` literals in `tests/config.test.ts`; an absent key already means "off" to `resolveMode`. The `POSTGRES_URL` bootstrap now also writes `defaultDatabase: "default"` alongside the generated entry.
- `src/bootstrap.ts` — `buildCore()` is async: it loads the config, resolves the mode with `resolveMode({}, {}, config)` (config source only — CLI/env land in ticket 03), and in mode validates the fixed database, logs one stderr line, and deliberately does **not** start the config watcher. New private `resolveFixedDatabase` enforces that `defaultDatabase` is set and names a configured entry even with exactly one database (ADR-0001). `ServerCore` now carries the resolved `mode`.
- `src/server.ts` — `createMcpServer` accepts a `mode` option (default off) and derives its surface from `deriveToolCatalog(mode)` (tools + `gen_types` args) instead of the static registry, and skips the watcher in mode. This closes the second watcher site — both `buildCore` and `createMcpServer` previously called `startWatching`.
- `src/index.ts` — stdio and rest branches `await buildCore()`.

**Verification**

- Tests at the agreed seams only (no stdio harness): `tests/config.test.ts` (+3), `tests/bootstrap.test.ts` (async + temp `PG_MCP_CONFIG_PATH`; mode resolution, both startup-failure cases, log line, watcher-not-started via pooled-client identity, off-mode reconcile control), new `tests/server.test.ts` (createMcpServer watcher skip + off-mode control). Full suite **180 pass / 0 fail**, `tsc --noEmit` clean.
- Every new suite mutation-tested: 7 deliberate bugs, each turned exactly the expected test(s) red — no vacuous tests.
- Throwaway stdio smoke test (not committed): mode on → 8 inspection tools, no `pg_db_*`/`get_url`, no `database` params, `gen_types` args `["schema","tables"]`, startup log on stderr; misconfigured → exit 1 with a clear message; mode off → unchanged 14-tool surface.

**Deferred (by ticket order, not oversight)**

- HTTP + REST still serve the full surface in mode until ticket 05 (REST/CLI enforcement + `/healthz` mode indicator).
- User-facing docs (README config schema, `--help`, skill document) are ticket 06. The README schema section already omits `defaultDatabase` (pre-existing gap).
- Startup config errors render with Bun's default stack trace, consistent with existing invalid-config errors; the message itself is clear and actionable.