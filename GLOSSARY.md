# pg-mcp

A PostgreSQL MCP server that exposes database inspection and query tools to AI assistants over stdio, HTTP, REST, and CLI transports.

## Language

**Single-database mode**:
A server mode in which exactly one database — the fixed database — is available. Database management tools (`pg_db_*`) and `get_url` are omitted, and tools carry no `database` parameter.
_Avoid_: fixed connection mode, locked mode

**Fixed database**:
The single database a server in single-database mode resolves to. Supplied either by `defaultDatabase` in the configuration (which must name an existing entry) or at runtime via the `--database-url` argument, which implies single-database mode.
_Avoid_: default database (ambiguous with the `defaultDatabase` config key's role in multi-database mode)