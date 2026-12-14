# 04: Environment-variable defaults for every pool option

**What to build:** An operator tunes pooling for an entire deployment without editing the config file,
by setting `PG_MCP_POOL_MAX`, `PG_MCP_POOL_IDLE_TIMEOUT`, `PG_MCP_POOL_CONNECTION_TIMEOUT`,
`PG_MCP_POOL_MAX_LIFETIME`, or `PG_MCP_POOL_PREPARE` in a container or service unit.

These act as **defaults, not ceilings**: a per-database config value still wins, so one database may
legitimately exceed the fleet-wide setting. Resolution stays per option, so a database that pins
`max` in config can still inherit the environment's idle timeout.

**Blocked by:** 03 (The remaining pool options, configurable per database) — the environment cannot
supply options the schema and client do not yet understand.

**Status:** resolved

- [x] Each of the five environment variables supplies a default for its option, and a per-database
      config value overrides it, verified per option by unit tests.
- [x] Resolution is per field: a config value for one option does not suppress the environment value
      for another.
- [x] Environment values arrive as strings and are parsed and validated; a malformed value fails at
      startup naming the variable, not silently coercing or falling back.
- [x] A boolean variable accepts the unambiguous spellings the project already uses for boolean
      switches, and rejects nonsense.
- [x] The resolver reports the environment as the source for values it supplied, which later tickets
      use to display effective values.
- [x] Unit tests cover: environment alone, config overriding environment, environment plus URL-free
      defaults, and each malformed form.

## Answer

Implemented test-first at the pure resolver seam, then wired through every startup path and the
handler funnel.

**Resolver** — `src/pool-config.ts`: `resolvePool(entry, inputs)` takes explicit `inputs.env` (no
ambient reads inside the resolver), parses each of the five `PG_MCP_POOL_*` variables, validates it,
and uses it per field between the config `pool` value and Bun's default. `PoolSource` gains `"env"`.
Malformed values throw naming the variable: `max` must be an integer ≥ 1; the three durations finite
numbers ≥ 0; `prepare` accepts `true`/`false`/`1`/`0` (trimmed, case-insensitive) and rejects anything
else. Every present variable is validated even when a config value overrides it. The env variable
names live in one exported `POOL_ENV_VARS` map.

**Startup failure** — `validatePoolConfiguration(config, inputs)` validates the environment layer
(and every configured entry) and is called after config load in `buildCore` (stdio/rest), the HTTP
branch in `src/index.ts`, and `runTool` (CLI). `ConfigManager` itself stays source-agnostic.

**Wiring** — `clientForDatabase` and `SqlPool.reconcile` pass `{ env: process.env }` into
`resolvePool`, so environment defaults take effect at the single client-construction path; no second
construction site.

**Tests** — resolver unit tests cover environment alone for all five options, config overriding env
per option (including `prepare`), per-field mixing (config max + env idle/prepare + defaults), and
every malformed shape naming its variable. `bootstrap.test.ts` proves a malformed variable fails
startup.

**Docs** — README gains a "Pool Environment Defaults" table and states defaults-not-ceilings and
fail-fast behavior.
