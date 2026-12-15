# Single-database mode

pg-mcp is often deployed as a locked-down service for a single PostgreSQL database, where the MCP client should never see database-management tools or choose among databases. We decided to add an explicit **single-database mode** (config key `singleDatabase`, env `PG_MCP_SINGLE_DATABASE`, CLI `--single-database`, precedence CLI > env > config) in which `pg_db_*` tools and `get_url` are omitted, the `database` parameter is removed from all tool schemas, and the fixed database is always named by `defaultDatabase`. A runtime-only `--database-url <url>` argument implies the mode and overrides everything, including an explicit disable.

## Considered Options

- **Implicit mode when exactly one database is configured**: rejected — the tool surface would depend on config *contents* and could change mid-session, surprising MCP clients.
- **Fail fast when multiple databases are configured**: rejected in favor of requiring `defaultDatabase` to be set and to name an existing entry; extra entries stay configured but unreachable.
- **Keep the config auto-reload watcher active**: rejected — the mode is a lockdown guarantee, so config changes require a restart rather than hot-reloading the fixed database's identity.
- **Keep `get_url` available**: rejected — even redacted, it leaks host/dbname; the threat model for locked-down deployments says omit it.
- **Persist `--database-url` into the config file**: rejected — a CLI flag silently mutating user config is surprising; the URL lives only for the process lifetime.

## Consequences

- The tool catalog is no longer static: it depends on the mode, so transports (stdio, HTTP, REST, CLI) must all derive their surface from the same mode-aware catalog.
- `--database-url` puts credentials in argv, visible via `ps`; the env var remains the safer channel for secrets. This is documented, not prevented.
- Disabling the watcher means operators must restart to change the fixed database's URL or ttl.