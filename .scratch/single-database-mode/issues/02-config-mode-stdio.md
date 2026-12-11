# 02: Config-declared single-database mode, end-to-end over stdio MCP

**What to build:** The first end-to-end tracer bullet. An operator sets `singleDatabase: true` and a valid `defaultDatabase` in the config file; starting the stdio MCP server then exposes only the inspection/query tools bound to the fixed database. The `pg_db_*` tools and `get_url` are absent from the tool list, no tool carries a `database` parameter, and the `gen_types` prompt has no `database` argument. If `defaultDatabase` is unset or names a missing entry, the server refuses to start with a clear error. On successful start, one log line names the mode and the fixed database. The config auto-reload watcher is not started in this mode. The `POSTGRES_URL` bootstrap (no config file present) also writes `defaultDatabase` so env-var-only setups work.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** ready-for-agent

- [ ] The config schema accepts an optional `singleDatabase` boolean (default false), Zod-validated like every other key.
- [ ] With `singleDatabase: true` and a valid `defaultDatabase`, the stdio server's tool list omits `pg_db_*` and `get_url`, and no tool schema exposes `database`.
- [ ] The `gen_types` prompt no longer accepts a `database` argument in this mode.
- [ ] Startup fails with a clear error when `defaultDatabase` is unset or names a missing entry, even if exactly one database is configured.
- [ ] A single startup log line names the mode and the fixed database (credentials redacted if a URL is involved).
- [ ] The config auto-reload watcher is not started in single-database mode.
- [ ] The `POSTGRES_URL` bootstrap writes `defaultDatabase: "default"` alongside the generated database entry.
- [ ] Tests use the existing ConfigManager seam (temp config files) and the shared catalog derivation; multi-database behavior with the mode off is unchanged.