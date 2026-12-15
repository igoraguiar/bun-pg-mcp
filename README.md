# pg-mcp

PostgreSQL MCP (Model Context Protocol) server with multi-database support. This tool allows you to interact with PostgreSQL databases through MCP-compatible clients like Cursor, Claude, and other AI-powered development tools.

## Features

- Multi-database support with configuration management
- Single-database mode for locked-down deployments (one fixed database; management tools omitted)
- Connection pooling with automatic cleanup
- Auto-reload configuration on file changes
- Backward compatibility with single database setups
- Secure credential handling

## Installation

To install dependencies:

```bash
bun install
```

To run:

```bash
bun run src/index.ts
```

## Configuration

### Configuration Path

The configuration file location is determined by the `PG_MCP_CONFIG_PATH` environment variable. If not set, it defaults to:

```
$HOME/.config/pg-mcp/config.json
```

You can set a custom configuration path:

```bash
export PG_MCP_CONFIG_PATH="/path/to/your/config.json"
```

### Configuration Schema

The configuration file follows this JSON schema:

```json
{
  "databases": {
    "database_name": {
      "url": "postgresql://user:password@host:port/database",
      "ttl": 60000,
      "pool": {
        "max": 10,
        "idleTimeout": 0,
        "connectionTimeout": 30,
        "maxLifetime": 0,
        "prepare": true
      }
    }
  },
  "autoReload": true,
  "defaultDatabase": "database_name",
  "singleDatabase": false
}
```

**Fields:**

- `databases`: Object containing database configurations
  - `database_name`: Unique identifier for the database
    - `url`: PostgreSQL connection URL (required). Its query string may carry pool options and PostgreSQL session parameters — including `statement_timeout` for query timeouts (see [Query Timeouts](#query-timeouts)).
    - `ttl`: Time-to-live for connection pooling in milliseconds (default: 60000)
    - `pool`: Optional per-database connection-pool settings; every field is optional and resolves independently.
      **Timeouts and lifetimes here are in seconds (Bun's unit), unlike `ttl` above, which is in milliseconds.**
      - `max`: Maximum concurrent connections to this database (integer ≥ 1, default 10)
      - `idleTimeout`: Close a connection idle this many seconds; `0` keeps connections open (default 0). It does not limit how long a caller waits when the pool is busy.
      - `connectionTimeout`: Seconds to wait when establishing a connection (default 30)
      - `maxLifetime`: Maximum lifetime of a connection in seconds; `0` means no maximum (default 0)
      - `prepare`: Whether Bun automatically creates prepared statements (boolean, default true)

      Each option resolves **independently** through the precedence chain **CLI flag > config `pool` field > connection-URL query parameter > environment variable > Bun's default**. Setting one option at a higher level never suppresses a sibling option's value from a lower level, and the environment is a default rather than a ceiling: a per-database config value can exceed it.
- `autoReload`: Enable automatic configuration reloading when the file changes (default: false)
- `defaultDatabase`: Name of the database used when no `database` argument is given; also the required fixed database in single-database mode
- `singleDatabase`: Enable single-database mode (default: false)

### Configuration Example

```json
{
  "databases": {
    "default": {
      "url": "postgresql://user:password@localhost:5432/myapp",
      "ttl": 60000,
      "pool": {
        "max": 20,
        "idleTimeout": 1800,
        "maxLifetime": 3600
      }
    },
    "analytics": {
      "url": "postgresql://user:password@analytics-host:5432/analytics",
      "ttl": 120000
    }
  },
  "autoReload": true
}
```

In this example `ttl` is in **milliseconds** (`60000` = 60 s), while every duration inside `pool` is in **seconds** (`idleTimeout: 1800` = 30 min, `maxLifetime: 3600` = 1 h). The two units coexist in one entry deliberately; `ttl` is the legacy field and is not used for pool idle cleanup — use `pool.idleTimeout` for that.

Pool settings are resolved when a database's client is created. **Changes to pool settings take effect on restart**: pg-mcp never rebuilds a connected client on config reload (so in-flight queries are not dropped), and `pg_db_update` says so when pool settings change on an already-connected database. `pg_db_list` shows the effective values after the full precedence chain resolves.

### Pool Environment Defaults

Each pool option also has a deployment-wide environment-variable default, so a container or service unit can tune pooling without editing the config file:

| Environment variable | Option | Unit |
| --- | --- | --- |
| `PG_MCP_POOL_MAX` | `max` | integer ≥ 1 |
| `PG_MCP_POOL_IDLE_TIMEOUT` | `idleTimeout` | seconds |
| `PG_MCP_POOL_CONNECTION_TIMEOUT` | `connectionTimeout` | seconds |
| `PG_MCP_POOL_MAX_LIFETIME` | `maxLifetime` | seconds |
| `PG_MCP_POOL_PREPARE` | `prepare` | `true`, `false`, `1`, `0` |

These are **defaults, not ceilings**: a per-database `pool` value still wins, and each option resolves independently. An invalid environment value fails startup with an error naming the variable.

### Pool Options in the Connection URL

A connection URL's query string may carry pool options, using **Bun's snake_case spellings** and **seconds** for all durations:

| URL parameter | Option | Unit |
| --- | --- | --- |
| `max` | `max` | integer ≥ 1 |
| `idle_timeout` | `idleTimeout` | seconds |
| `connection_timeout` | `connectionTimeout` | seconds |
| `max_lifetime` | `maxLifetime` | seconds |
| `prepare` | `prepare` | `true`, `false`, `1`, `0` |

Example: `postgresql://user:password@localhost:5432/myapp?max=4&idle_timeout=20` resolves to `max: 4` and `idleTimeout: 20` (seconds). If the same entry also sets `pool.max` in the config file, the config value wins for `max` while the URL's `idle_timeout` still supplies `idleTimeout`.

Bun also accepts `connect_timeout` as an alias for `connection_timeout`. URL parameters rank **above environment defaults and below the config `pool` block** (`config > URL > env > default`), resolved per option. pg-mcp parses and removes the pool keys itself before handing the URL to Bun; all other query keys (`application_name`, `search_path`, …) are left exactly as written and still reach PostgreSQL as startup parameters.

Spelling is strict: a camelCase or misspelled pool key (`?idleTimeout=20`, `?idle_timout=20`) fails startup with an error naming the correct spelling and its unit (seconds for durations). This matters because Bun forwards unrecognized query keys to the PostgreSQL server as startup parameters rather than rejecting them locally — without pg-mcp's check, a mis-cased pool key would be sent to the server and silently misunderstood or refused there.

### Pool CLI Flags

Every mode accepts `--pool-*` flags, which sit at the **top** of the precedence chain and override the config file, URL parameters, and environment variables per option:

| CLI flag | Option | Unit |
| --- | --- | --- |
| `--pool-max <n>` | `max` | integer ≥ 1 |
| `--pool-idle-timeout <seconds>` | `idleTimeout` | seconds |
| `--pool-connection-timeout <seconds>` | `connectionTimeout` | seconds |
| `--pool-max-lifetime <seconds>` | `maxLifetime` | seconds |
| `--pool-prepare <bool>` | `prepare` | `true`, `false`, `1`, `0` |

Flags take effect in every mode, including `--database-url` runtime usage with no config file. Invalid values fail startup naming the flag. Like all CLI flags, pool flags are visible in process arguments (`ps`).

### Pool Validation and Shared URLs

Every pool value is validated under the same bounds wherever it comes from — config file, CLI flag, URL parameter, or environment variable: `max` is an integer at least 1, the three durations are finite numbers at least 0 (seconds), and `prepare` is a boolean. An invalid value fails startup with an error naming the option and its source (for example the config file path and key, `PG_MCP_POOL_MAX`, the URL key, or `--pool-max`); pg-mcp never warns and falls back to a default.

Because clients are cached per connection URL, two database entries that share the exact same URL must resolve to identical pool settings. Identical resolved settings are accepted (the aliasing case); any conflicting option fails startup and names both entries and the conflicting option. Conflicting resolved settings are detected per option, so a config value for one entry that disagrees with an environment default inherited by another entry is caught too.

### Query Timeouts

pg-mcp has no query-timeout key of its own. To cancel long-running queries, set PostgreSQL's **`statement_timeout`** on the database's connection URL; pg-mcp leaves it untouched and Bun forwards it to PostgreSQL as a session startup parameter, so the **server** cancels the statement (SQLSTATE `57014`, `canceling statement due to statement timeout`) instead of only the client giving up.

```json
{
  "databases": {
    "myapp": {
      "url": "postgresql://user:password@localhost:5432/myapp?statement_timeout=120000"
    }
  }
}
```

- **Unit is milliseconds** (`120000` = 120 s) — unlike the `pool` durations, which are in seconds.
- Applies to every statement executed on that database entry's pooled connections, including pg-mcp's own schema/introspection queries.
- Per database entry: add it to each URL that should be bounded. It also works with `POSTGRES_URL` and `--database-url`.
- Applied when the connection is established, so changing it requires a restart (pool clients are cached, same as pool options).
- Equivalent libpq-style form, if you prefer `options`: `?options=-c%20statement_timeout%3D120000`.

This limits each individual statement, not the total time of a multi-statement transaction. On PostgreSQL 17+ you can also set `transaction_timeout` the same way.

Note: the REST mode per-request timeout (30 s) only bounds the HTTP response; it does not cancel the query on PostgreSQL. Use `statement_timeout` for server-side cancellation in every mode.

### Migration from POSTGRES_URL

If no configuration file exists but the `POSTGRES_URL` environment variable is set, pg-mcp will automatically create a default configuration with a single database entry named "default".

## Single-Database Mode

By default pg-mcp serves every configured database and exposes the `pg_db_*` management tools and `get_url`. **Single-database mode** serves exactly one **fixed database**: the `pg_db_*` tools and `get_url` are omitted, and no tool carries a `database` parameter. This is intended for locked-down deployments — a hosted MCP endpoint, a CI helper, or a read-only inspector — where the client should never add, remove, or repoint databases.

### Declaring the mode

The mode can be declared three ways. Precedence is **CLI > env > config**:

| Source | How | Notes |
|--------|-----|-------|
| CLI flag | `--single-database` | Highest precedence |
| Environment variable | `PG_MCP_SINGLE_DATABASE=1` | An explicit falsy value (`false`, `0`, empty) disables the mode, overriding a config `true` |
| Config key | `"singleDatabase": true` | Lowest precedence |

The fixed database is the config's `defaultDatabase` entry, which must be set and must name a configured database — even when exactly one database is configured. A misconfigured lockdown fails loudly at startup.

### Runtime fixed database with `--database-url`

`--database-url <url>` implies single-database mode and wins over every other declaration (including an explicit disable). The fixed database is that URL; it is runtime-only, never persisted, and the config's `databases` map is ignored (a default pool TTL of 60000 applies).

> **Caveat:** `--database-url` puts credentials in argv, visible via `ps`. The `PG_MCP_SINGLE_DATABASE` environment variable (with the URL in the config file or `POSTGRES_URL`) remains the safer channel for secrets.

### Behavior

- The mode applies uniformly to all transports (stdio, http, rest, cli) — there is no transport through which the lockdown can be bypassed.
- In `cli` mode, passing `--database` is a hard error.
- The config auto-reload watcher is disabled; a restart is the only way to change the fixed database's URL or TTL.
- `GET /healthz` reports the mode (`singleDatabase`) without secrets.

## REST API Mode

Besides the MCP transports (`stdio`, `http`) and one-shot `cli` mode, pg-mcp can run as a standalone long-running **REST** server that exposes every registered tool over plain HTTP for clients that do not speak MCP (scripts, CI jobs, web apps).

### Launching

```bash
pg-mcp --mode rest [--rest-host <host>] [--rest-port <port>] [--api-token <token>]
```

| Flag | Default | Description |
|------|---------|-------------|
| `--rest-host` | depends on auth | Bind host for rest mode (see fail-closed behavior below) |
| `--rest-port` | `3839` | Port for rest mode |
| `--api-token` | — | Bearer token protecting the API (or set via environment variable) |

The bind port is distinct from http mode (`3838`) to avoid accidental collisions.

Print a ready-to-use agent skill for this transport with `pg-mcp --mode rest --skill` (analogous to `pg-mcp --mode cli --skill`).

### Authentication

Every protected route requires a Bearer token. Supply it with `--api-token` or the `PG_MCP_API_TOKEN` environment variable; the token is never persisted into the config file. Send it as an `Authorization` header:

```
Authorization: Bearer <token>
```

Missing or invalid tokens get a `401` JSON body before any handler runs. **Fail closed:** if no token is configured the server binds loopback-only by default; pass an explicit non-loopback `--rest-host` to expose it on the network (a warning is printed).

### Endpoints

- **`POST /api/invoke`** — invoke any registered tool. Body `{ "tool": "<name>", "args": { ... } }`. Returns the same JSON envelope used by CLI mode.
- **`GET /api/tools`** — list every registered tool with its name, description and argument names (behind auth). Same data the CLI help prints.
- **`GET /healthz`** — liveness probe returning version + database count only, no secrets (**no authentication required**).

Response envelope mirrors CLI mode (`result` on success, `error` message-only on failure). Status mapping: `200` success, `401` missing/invalid auth, `404` unknown tool, `400` malformed body or validation failure, `500` runtime failure.

Because REST executes through the same transport-neutral core as CLI/MCP, credential redaction in URLs and read-only query enforcement are inherited unchanged (write attempts fail). Network guards apply request-body size limits and per-request timeouts to the invoke path.

### Examples

```bash
# Invoke a tool (authenticated)
curl -s http://<host>:3839/api/invoke \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"tool":"pg_db_list","args":{}}'

# List registered tools
curl -s http://<host>:3839/api/tools -H "Authorization: Bearer <token>"

# Health check (no auth required)
curl -s http://<host>:3839/healthz
```

## Available Tools

pg-mcp provides comprehensive tools for database management and interaction, organized into three categories: configuration management, database querying, and utility functions.

### Database Configuration Management Tools

Tools for managing database configurations and connection pooling.

#### `pg_db_list`

**Description:** List all configured databases with their connection details, TTL settings, and effective pool settings.

**Parameters:** None

**Returns:** Array of database configurations with redacted credentials, each including `pool` (the effective value of all five pool options after the full precedence chain resolves) and `poolSources` (where each effective value came from: `cli`, `config`, `url`, `env`, or `default`)

**Example:**

```json
{
  "name": "pg_db_list"
}
```

**Response Example:**

```json
{
  "result": [
    {
      "name": "default",
      "url": "postgresql://user:***@localhost:5432/myapp",
      "ttl": 60000,
      "pool": {
        "max": 20,
        "idleTimeout": 1800,
        "connectionTimeout": 30,
        "maxLifetime": 3600,
        "prepare": true
      },
      "poolSources": {
        "max": "config",
        "idleTimeout": "config",
        "connectionTimeout": "default",
        "maxLifetime": "config",
        "prepare": "default"
      }
    },
    {
      "name": "analytics",
      "url": "postgresql://user:***@analytics-host:5432/analytics",
      "ttl": 120000,
      "pool": {
        "max": 10,
        "idleTimeout": 0,
        "connectionTimeout": 30,
        "maxLifetime": 0,
        "prepare": true
      },
      "poolSources": {
        "max": "default",
        "idleTimeout": "default",
        "connectionTimeout": "default",
        "maxLifetime": "default",
        "prepare": "default"
      }
    }
  ]
}
```

#### `pg_db_add`

**Description:** Add a new database configuration to the connection pool.

**Parameters:**

- `name` (string, required): Unique identifier for the database
- `url` (string, required): PostgreSQL connection URL (must be valid URL format)
- `ttl` (number, optional): Time-to-live for connections in milliseconds (default: 60000)
- `pool` (object, optional): Per-database pool options, validated with the same bounds as the config file (`max`, `idleTimeout`, `connectionTimeout`, `maxLifetime`, `prepare`). The new database's client is created immediately with these settings.

**Returns:** Confirmation with the added database configuration (credentials redacted)

**Example:**

```json
{
  "name": "pg_db_add",
  "arguments": {
    "name": "production",
    "url": "postgresql://user:password@prod-host:5432/myapp",
    "ttl": 30000,
    "pool": { "max": 20, "idleTimeout": 1800 }
  }
}
```

#### `pg_db_update`

**Description:** Update an existing database configuration. You can update the URL, TTL, pool settings, or any combination.

**Parameters:**

- `name` (string, required): Identifier of the database to update
- `url` (string, optional): New PostgreSQL connection URL
- `ttl` (number, optional): New TTL value in milliseconds
- `pool` (object, optional): Pool options to update, validated with the same bounds as the config file. A partial block is merged into the existing `pool` block.

**Returns:** Confirmation with updated configuration. When `pool` is supplied for a database whose client is already connected, the response includes a `notice` that the change is not effective until that client is rebuilt (restart the server); the live connection is kept open. A new or not-yet-connected entry's client picks up the new settings immediately.

**Example:**

```json
{
  "name": "pg_db_update",
  "arguments": {
    "name": "production",
    "ttl": 45000,
    "pool": { "max": 30 }
  }
}
```

#### `pg_db_remove`

**Description:** Remove a database configuration and close its connection pool.

**Parameters:**

- `name` (string, required): Identifier of the database to remove

**Returns:** Confirmation of removal

**Example:**

```json
{
  "name": "pg_db_remove",
  "arguments": {
    "name": "staging"
  }
}
```

#### `pg_db_reload`

**Description:** Reload the database configuration from disk and reconcile the connection pool. Useful after manual configuration file changes or to refresh stale configurations.

**Parameters:** None

**Returns:** List of all configured database names after reload

**Example:**

```json
{
  "name": "pg_db_reload"
}
```

---

### Database Query Tools

Tools for querying and inspecting PostgreSQL databases. All tools support an optional `database` parameter to select which database to query.

> **Note on Database Selection:**
>
> - When only **one database is configured**, the `database` parameter is optional and automatically uses that database
> - When **multiple databases are configured**, you **must** specify the `database` parameter
> - If neither condition is met, an error will indicate which databases are available

#### `pg_get_server_version`

**Description:** Retrieve the PostgreSQL server version and detailed version information.

**Parameters:**

- `database` (string, optional): Name of the database to connect to

**Returns:** PostgreSQL version information

**Example:**

```json
{
  "name": "pg_get_server_version",
  "arguments": {
    "database": "production"
  }
}
```

#### `get_url`

**Description:** Retrieve the connection URL for a specific database (with credentials redacted for security).

**Parameters:**

- `database` (string, optional): Name of the database

**Returns:** Redacted PostgreSQL connection URL

**Example:**

```json
{
  "name": "get_url",
  "arguments": {
    "database": "default"
  }
}
```

#### `pg_list_schemas`

**Description:** List all schemas available in the selected database.

**Parameters:**

- `database` (string, optional): Name of the database to query

**Returns:** Array of schema names

**Example:**

```json
{
  "name": "pg_list_schemas",
  "arguments": {
    "database": "production"
  }
}
```

**Response Example:**

```json
{
  "result": ["public", "auth", "api", "analytics"]
}
```

#### `pg_list_tables`

**Description:** List all tables in a specific schema of the selected database.

**Parameters:**

- `schema` (string, required): Name of the schema to query
- `database` (string, optional): Name of the database to query

**Returns:** Array of table names in the specified schema

**Example:**

```json
{
  "name": "pg_list_tables",
  "arguments": {
    "schema": "public",
    "database": "production"
  }
}
```

**Response Example:**

```json
{
  "result": ["users", "posts", "comments", "categories"]
}
```

#### `pg_describe_table`

**Description:** Get detailed information about a specific table, including columns, data types, nullability, defaults, and foreign key constraints.

**Parameters:**

- `schema` (string, required): Name of the schema containing the table
- `table` (string, required): Name of the table to describe
- `database` (string, optional): Name of the database to query

**Returns:** Comprehensive table structure with columns and foreign key relationships

**Example:**

```json
{
  "name": "pg_describe_table",
  "arguments": {
    "schema": "public",
    "table": "users",
    "database": "production"
  }
}
```

**Response Example:**

```json
{
  "result": {
    "schema_name": "public",
    "table_name": "users",
    "columns": [
      {
        "column_name": "id",
        "data_type": "integer",
        "is_nullable": false,
        "column_default": "nextval('users_id_seq'::regclass)"
      },
      {
        "column_name": "email",
        "data_type": "character varying",
        "is_nullable": false,
        "column_default": null
      }
    ],
    "foreign_keys": [
      {
        "constraint_name": "posts_user_id_fk",
        "column_name": "id",
        "referenced_table_schema": "public",
        "referenced_table_name": "posts",
        "referenced_column_name": "user_id"
      }
    ]
  }
}
```

#### `pg_execute_query`

**Description:** Execute a read-only SQL query against the selected database. Queries are restricted to SELECT operations for security.

**Parameters:**

- `query` (string, required): SQL SELECT query to execute
- `database` (string, optional): Name of the database to query against

**Returns:** Query results as JSON array

**Example:**

```json
{
  "name": "pg_execute_query",
  "arguments": {
    "query": "SELECT * FROM users WHERE created_at > NOW() - INTERVAL '7 days' LIMIT 10",
    "database": "production"
  }
}
```

**Response Example:**

```json
{
  "result": [
    {
      "id": 1,
      "email": "user@example.com",
      "created_at": "2024-10-22T10:30:00Z"
    },
    {
      "id": 2,
      "email": "another@example.com",
      "created_at": "2024-10-23T15:45:00Z"
    }
  ]
}
```

---

### Utility Functions

#### `gen_types` (Prompt)

**Description:** Generate TypeScript type definitions for specified tables. This is an interactive prompt that uses other tools to gather table information.

**Parameters:**

- `schema` (string, optional): Schema name containing the tables
- `tables` (string, optional): Comma-separated list of table names

**Returns:** TypeScript type definitions based on table structures

**Example Usage:**
To generate TypeScript types for the `users` and `posts` tables in the `public` schema, use:

```
schema: public
tables: users, posts
```

---

## Complete Workflow Examples

### Example 1: Explore a Single Database

When you have only one database configured, you can omit the `database` parameter:

```json
[
  { "name": "pg_list_schemas" },
  { "name": "pg_list_tables", "arguments": { "schema": "public" } },
  {
    "name": "pg_describe_table",
    "arguments": { "schema": "public", "table": "users" }
  }
]
```

### Example 2: Work with Multiple Databases

When multiple databases are configured, always specify which one to use:

```json
[
  { "name": "pg_db_list" },
  {
    "name": "pg_get_server_version",
    "arguments": { "database": "production" }
  },
  { "name": "pg_list_schemas", "arguments": { "database": "production" } },
  {
    "name": "pg_execute_query",
    "arguments": {
      "database": "analytics",
      "query": "SELECT COUNT(*) FROM events"
    }
  }
]
```

### Example 3: Add and Configure a New Database

```json
[
  {
    "name": "pg_db_add",
    "arguments": {
      "name": "staging",
      "url": "postgresql://user:password@staging-host:5432/app",
      "ttl": 45000
    }
  },
  { "name": "pg_db_list" },
  { "name": "pg_get_server_version", "arguments": { "database": "staging" } }
]
```

### Example 4: Query Multiple Databases

```json
[
  {
    "name": "pg_execute_query",
    "arguments": {
      "database": "production",
      "query": "SELECT COUNT(*) as user_count FROM users"
    }
  },
  {
    "name": "pg_execute_query",
    "arguments": {
      "database": "analytics",
      "query": "SELECT COUNT(*) as event_count FROM events"
    }
  }
]
```

## Connection Pooling

pg-mcp caches one Bun `SQL` client per connection URL; each client owns Bun's connection pool and is configured from the resolved `pool` options:

- `max` caps concurrent connections (default 10); callers beyond the cap queue for an available connection
- `idleTimeout` closes a connection that has been idle for this many seconds; `0` (the default) keeps connections open. It does not limit how long a caller waits for a connection when the pool is busy
- `connectionTimeout` bounds connection establishment (default 30 seconds); `maxLifetime` recycles a connection after this many seconds (`0` means no maximum)
- `prepare` controls Bun's automatic prepared statements (default `true`)
- All durations are in **seconds**, unlike the legacy `ttl` entry field (milliseconds), which is accepted for compatibility but not applied to Bun's pool
- Pool options resolve per field through `CLI flag > config pool > URL parameter > env var > Bun default` and are applied when the client is created; changing them requires a restart for an already-connected database. A new or not-yet-connected database's client picks up its settings immediately
- Config auto-reload reconciles the set of databases (adding/removing clients), but deliberately does not rebuild an existing client whose pool settings changed; `pg_db_update` reports the restart requirement and `pg_db_list` shows effective values

## Auto-Reload

When `autoReload` is set to `true` in the configuration, pg-mcp will automatically reload the configuration file when changes are detected. This allows you to add, remove, or modify database configurations without restarting the server.

## Building

To build the project for distribution:

```bash
bun run build
```

To compile a standalone executable:

```bash
bun run compile
```

This project was created using `bun init` in bun v1.2.15. [Bun](https://bun.sh) is a fast all-in-one JavaScript runtime.
