# 01: Foundation — mode resolution + catalog derivation (pure module)

**What to build:** A single I/O-free module that is the keystone for single-database mode. Given the CLI arguments, environment, and loaded configuration, it resolves whether single-database mode is active and which fixed database (if any) is supplied at runtime, applying the full precedence: a runtime `--database-url` wins over everything (including an explicit disable), then the `--single-database` CLI flag, then the `PG_MCP_SINGLE_DATABASE` environment variable (explicit falsy disables, overriding config), then the `singleDatabase` config key. It also derives the mode-aware tool catalog: in single-database mode the `pg_db_*` tools and `get_url` are dropped, the `database` field is stripped from every remaining tool's schema, and the `gen_types` prompt loses its `database` argument. Every transport will consume this module so the four surfaces cannot drift.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A pure module exposes mode resolution and catalog derivation with no filesystem, network, or process-env reads inside the functions (inputs are passed in).
- [ ] Precedence is implemented exactly: `--database-url` > `--single-database` flag > `PG_MCP_SINGLE_DATABASE` env > `singleDatabase` config; an explicit env falsy value disables a config `true`.
- [ ] Catalog derivation in single-database mode omits `pg_db_list`, `pg_db_add`, `pg_db_update`, `pg_db_remove`, `pg_db_reload`, and `get_url`.
- [ ] Catalog derivation strips the `database` field from every remaining tool schema and from the `gen_types` prompt arguments.
- [ ] With the mode off, the derived catalog is identical to the full static registry.
- [ ] Unit tests cover the full precedence matrix (all three sources on/off combinations, `--database-url` beating an explicit disable, env falsy semantics) and catalog derivation for both modes, asserting external behavior only.