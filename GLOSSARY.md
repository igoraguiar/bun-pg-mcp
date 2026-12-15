# pg-mcp

A PostgreSQL MCP server that exposes database inspection and query tools to AI assistants over stdio, HTTP, REST, and CLI transports.

## Language

**Single-database mode**:
A server mode in which exactly one database — the fixed database — is available. Database management tools (`pg_db_*`) and `get_url` are omitted, and tools carry no `database` parameter.
_Avoid_: fixed connection mode, locked mode

**Fixed database**:
The single database a server in single-database mode resolves to. Supplied either by `defaultDatabase` in the configuration (which must name an existing entry) or at runtime via the `--database-url` argument, which implies single-database mode.
_Avoid_: default database (ambiguous with the `defaultDatabase` config key's role in multi-database mode)

**Pool options**:
The five Bun `SQL` pool settings pg-mcp exposes: `max` (maximum concurrent connections, integer ≥ 1), `idleTimeout`, `connectionTimeout`, and `maxLifetime` (durations in seconds), and `prepare` (boolean). They map one-to-one onto Bun's options object; only the connection-URL form uses snake_case spellings.
_Avoid_: pool size (for the whole option set), connection limit (ambiguous with PostgreSQL's `max_connections`)

**Pool block**:
The optional per-database `pool` object in the configuration file (and the `pool` argument accepted by `pg_db_add`/`pg_db_update`). Every field is optional and resolves independently through the precedence chain.
_Avoid_: pool config (ambiguous with environment/CLI/URL sources)

**Pool source**:
Where an effective pool value came from: `cli` (a `--pool-*` flag), `config` (the database's `pool` block), `url` (a connection-URL query parameter), `env` (a `PG_MCP_POOL_*` variable), or `default` (Bun's documented default). Reported per option by the resolver and in `pg_db_list` as `poolSources`.
_Avoid_: origin (use pool source)

**Effective pool value**:
The value a database's Bun client actually receives after the full precedence chain resolves per option — what `pg_db_list` reports in `pool`, and what `pg_db_add`'s created client uses. Not merely the raw value written in the config file.
_Avoid_: configured value (when the resolved value is meant)

**Pool precedence**:
The per-option resolution order **CLI flag > config `pool` field > connection-URL query parameter > environment variable > Bun default**. Each option falls back independently, so a higher level for one option never suppresses a lower level's value for a sibling; environment values are defaults, not ceilings.
_Avoid_: override order (use pool precedence)

**Shared-URL pool conflict**:
A startup failure when two database entries share the exact same connection URL but resolve to different pool settings. Identical resolved settings are accepted (the aliasing case); conflicting resolved values fail startup naming both entries and the conflicting option, preserving one client per URL.
_Avoid_: duplicate database error (the entries may legitimately alias)

**Restart-only pool change**:
The rule that pool settings are resolved at client creation: for an already-connected database, a `pool` change is stored in config but not applied until its client is rebuilt via restart; config auto-reload does not drop the live client. `pg_db_update` returns a notice when this applies.
_Avoid_: live pool reload
