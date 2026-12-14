# 04: Environment-variable defaults for every pool option

**What to build:** An operator tunes pooling for an entire deployment without editing the config file,
by setting `PG_MCP_POOL_MAX`, `PG_MCP_POOL_IDLE_TIMEOUT`, `PG_MCP_POOL_CONNECTION_TIMEOUT`,
`PG_MCP_POOL_MAX_LIFETIME`, or `PG_MCP_POOL_PREPARE` in a container or service unit.

These act as **defaults, not ceilings**: a per-database config value still wins, so one database may
legitimately exceed the fleet-wide setting. Resolution stays per option, so a database that pins
`max` in config can still inherit the environment's idle timeout.

**Blocked by:** 03 (The remaining pool options, configurable per database) — the environment cannot
supply options the schema and client do not yet understand.

**Status:** ready-for-agent

- [ ] Each of the five environment variables supplies a default for its option, and a per-database
      config value overrides it, verified per option by unit tests.
- [ ] Resolution is per field: a config value for one option does not suppress the environment value
      for another.
- [ ] Environment values arrive as strings and are parsed and validated; a malformed value fails at
      startup naming the variable, not silently coercing or falling back.
- [ ] A boolean variable accepts the unambiguous spellings the project already uses for boolean
      switches, and rejects nonsense.
- [ ] The resolver reports the environment as the source for values it supplied, which later tickets
      use to display effective values.
- [ ] Unit tests cover: environment alone, config overriding environment, environment plus URL-free
      defaults, and each malformed form.
