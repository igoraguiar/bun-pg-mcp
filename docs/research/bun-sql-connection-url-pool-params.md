# Bun SQL: connection-pool options via the connection URL

**Question.** Can the SQL connection-pool size (and related pool settings) be configured
through the connection URL — e.g. `postgresql://user:pass@host/db?max=4&idle_timeout=20` —
and what pool knobs does Bun's SQL client expose at all? This informs a proposed pg-mcp
feature: a global pool-size fallback (`PG_MCP_POOL_MAX`) plus a per-database key in
`DbEntrySchema`.

**Date.** 2026-12-13 · **Status.** Resolved — yes, Bun parses pool options from the URL
query string. pg-mcp does not currently expose any of them.

> Note on method: the `research` skill asks for a background agent with a fresh context.
> This harness exposes no sub-agent/task tool, so the investigation was run directly against
> primary sources (Bun's own docs and the shipped `bun-types` declarations) and captured here.

## TL;DR

- Bun's SQL client manages a **connection pool per `SQL` instance** and **reads pool options
  directly from the connection URL's query string**. The pool-size knob is **`max`**, default
  **10**.
- pg-mcp builds its client with a **bare URL** (`src/sql-pool.ts`: `new SQL(database)`), so
  every database runs on Bun's default `max: 10` and pg-mcp offers no way to change it.
- The URL keys are **snake_case** (`idle_timeout`), while the options-object keys are
  camelCase (`idleTimeout`). A camelCase key in the URL is **not** recognized and (on
  PostgreSQL) gets forwarded to the server as a startup parameter.
- All timeout/lifetime values are in **seconds**, not milliseconds.

## Findings

### 1. Bun parses pool options from the URL query string

Bun's docs have a dedicated section, "Connection URL parameters": *"Bun reads these keys from
the query string of a connection URL."* The pool-relevant keys (PostgreSQL adapter):

| URL key (snake_case) | Options-object key | Meaning | Default |
| --- | --- | --- | --- |
| `max` | `max` | Maximum connections in the pool | `10` |
| `connect_timeout` | `connectionTimeout` | Timeout establishing a connection | `30` (s) |
| `idle_timeout` | `idleTimeout` | See §4 — semantics disputed | `0` (s) |
| `max_lifetime` | `maxLifetime` | Max connection lifetime | `0` = forever (s) |
| `prepare` | `prepare` | Automatic prepared statements | `true` |

Source: <https://bun.com/docs/runtime/sql#connection-url-parameters>

The `max` default of `10` is confirmed in the shipped type declarations
(`node_modules/bun-types/sql.d.ts`): `/** Maximum number of connections in the pool @default 10 */ max?: number`.

### 2. The URL keys are snake_case; camelCase is not recognized

The docs table lists `connect_timeout`, `idle_timeout`, `max_lifetime` — **not**
`connectTimeout`, `idleTimeout`, `maxLifetime`. So the proposed example
`?max=4&idleTimeout=20000` would **not** set `idleTimeout`: `idleTimeout` is not a recognized
URL key, and per §3 it would be forwarded to the server. The correct URL form is
`?max=4&idle_timeout=20`.

### 3. Unrecognized keys are forwarded to the server (PostgreSQL)

*"On PostgreSQL, Bun sends every other key to the server as a startup parameter, like the
`connection` option: `?application_name=api&search_path=app`."* A misspelled or camelCase pool
key in the URL is therefore **not silently ignored** — it becomes a PostgreSQL startup parameter
(and may be rejected by the server). This is a real footgun for hand-written URLs.

Source: <https://bun.com/docs/runtime/sql#connection-url-parameters>

### 4. `idleTimeout` semantics: docs and type definitions disagree

- `bun-types/sql.d.ts`: *"Maximum time in seconds to wait for connection to become available"*
  (`@default 0`).
- Bun docs example: `idleTimeout: 30, // Close idle connections after 30s`.

These describe different behaviors (a wait-for-connection timeout vs. idle-connection eviction).
The docs' "Connection Pooling" section supports the idle-close reading — *"Bun starts the pool
… again after every connection has closed, for example at `idleTimeout`"* — so the type-def
comment looks suspect. **Verify empirically before relying on `idle_timeout` for idle eviction.**
This does not affect `max`, which is unambiguous.

Sources: `node_modules/bun-types/sql.d.ts`; <https://bun.com/docs/runtime/sql#connection-pooling>

### 5. Pool behavior (context for sizing)

From "Connection Pooling": Bun opens connections lazily (first query) up to `max`; concurrent
queries share open connections; `sql.begin`/`sql.reserve` need a dedicated connection and wait
for an idle one; when the pool is exhausted callers queue oldest-first. pg-mcp runs read-only
queries through `pg.begin("READ ONLY", …)` (`src/db/helpers.ts`), so each read-only query holds
a connection for the transaction's duration — concurrent load against one database genuinely
uses multiple connections, up to the cap.

Source: <https://bun.com/docs/runtime/sql#connection-pooling>

### 6. Precedence (URL vs options object) is not documented

The docs say the URL keys are "Same as the option" but do not state which wins when both a URL
param and an options-object field are present. **Not established from primary sources.** If
pg-mcp sets `max` via an options object *and* the URL carries `max`, confirm the winner before
relying on an override order.

## Implications for pg-mcp

- **Current state:** `src/sql-pool.ts` does `new SQL(database)` (bare URL) → Bun default
  `max: 10` per database; no config key or env var exists.
- **URL params are feasible but awkward as the primary mechanism:** snake_case-only keys,
  seconds-only units, and unknown keys leaking to the server as startup parameters make
  hand-written URLs error-prone. They also can't express a *global fallback* on their own.
- **Cleaner primary mechanism:** a pg-mcp-level setting resolved as
  **per-database key > `PG_MCP_POOL_MAX` env > default**, passed to Bun as an options object
  (`new SQL({ url, max })`). This gives an explicit precedence order and a global fallback,
  which URL params alone cannot.
- **URL params can still be supported for free** (Bun parses them) as a per-URL escape hatch,
  but pg-mcp should decide the precedence against its own setting (§6) and document the
  snake_case/seconds rules to avoid the §3 footgun.