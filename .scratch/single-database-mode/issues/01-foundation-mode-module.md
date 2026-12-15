# 01: Foundation — mode resolution + catalog derivation (pure module)

**What to build:** A single I/O-free module that is the keystone for single-database mode. Given the CLI arguments, environment, and loaded configuration, it resolves whether single-database mode is active and which fixed database (if any) is supplied at runtime, applying the full precedence: a runtime `--database-url` wins over everything (including an explicit disable), then the `--single-database` CLI flag, then the `PG_MCP_SINGLE_DATABASE` environment variable (explicit falsy disables, overriding config), then the `singleDatabase` config key. It also derives the mode-aware tool catalog: in single-database mode the `pg_db_*` tools and `get_url` are dropped, the `database` field is stripped from every remaining tool's schema, and the `gen_types` prompt loses its `database` argument. Every transport will consume this module so the four surfaces cannot drift.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A pure module exposes mode resolution and catalog derivation with no filesystem, network, or process-env reads inside the functions (inputs are passed in).
- [x] Precedence is implemented exactly: `--database-url` > `--single-database` flag > `PG_MCP_SINGLE_DATABASE` env > `singleDatabase` config; an explicit env falsy value disables a config `true`.
- [x] Catalog derivation in single-database mode omits `pg_db_list`, `pg_db_add`, `pg_db_update`, `pg_db_remove`, `pg_db_reload`, and `get_url`.
- [x] Catalog derivation strips the `database` field from every remaining tool schema and from the `gen_types` prompt arguments.
- [x] With the mode off, the derived catalog is identical to the full static registry.
- [x] Unit tests cover the full precedence matrix (all three sources on/off combinations, `--database-url` beating an explicit disable, env falsy semantics) and catalog derivation for both modes, asserting external behavior only.

## Answer

Implemented test-first as `src/mode.ts` + `tests/mode.test.ts` (30 cases).

**`resolveMode(cli, env, config)`** — pure, every input passed in. Precedence applied top-down and short-circuiting:
1. `--database-url` (trimmed; empty/whitespace-only is *not* a declaration) → mode on, URL returned as `fixedDatabaseUrl`. Wins over an explicit env/config disable.
2. `--single-database` flag → mode on. An absent/false flag does not veto a lower source.
3. `PG_MCP_SINGLE_DATABASE` — only consulted when *set*; `""`, `"0"`, `"false"` (trimmed, case-insensitive) disable, anything else enables. This is what lets an env falsy override a config `true`.
4. `singleDatabase` config key.

**`deriveToolCatalog(mode)`** — returns `{ tools, genTypesArgs }`. Mode off returns the static registry and the full `gen_types` shape unchanged. Mode on filters out the five `pg_db_*` tools plus `get_url`, and rebuilds every remaining schema (and the prompt's) via `withoutDatabase`, which destructures the key off into a **new** object — the static registry is never mutated, so full-mode behavior keeps its source of truth.

**Review findings acted on:** the initial "mode off is identical to the registry" test compared `catalog.tools` against `handlers` by reference, so it would have passed even if the function did nothing. Rewritten to compare name lists and per-tool argument-key lists, and to assert `pg_list_tables` still carries `database` when off. Verified the suite has teeth by mutation: making off-mode strip `database`, dropping `"0"` from the falsy set, and letting `--database-url` lose to the env var each turn exactly one test red.

**Deliberate non-goals honoured (ADR-0001):** no watcher, no `get_url`, no URL persistence, no implicit single-db detection.

Full suite green (168 pass / 0 fail), `tsc --noEmit` clean.