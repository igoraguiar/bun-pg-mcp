# Connection pool configuration

Every database pg-mcp talks to is served by a Bun `SQL` client, which owns a connection pool per
client instance and caps concurrent connections at `max` (**default 10**). pg-mcp constructs that
client from a bare connection string — `new SQL(database)` in `src/sql-pool.ts` — so no database
can be tuned, and the only way to raise or lower concurrency is to rewrite the URL in ways Bun
does not fully document. We decided to expose all five pool options Bun supports (`max`,
`idleTimeout`, `connectionTimeout`, `maxLifetime`, `prepare`) through a nested, partial `pool`
object on each `DbEntrySchema` entry, resolved against a four-level chain — **CLI flag > config
`pool` object > connection-URL query param > env var > Bun default** — with per-field fallback so
a single option can be set without restating the others. Timeout and lifetime values are in
**seconds**, Bun's native unit, and invalid values fail fast at startup naming both the key and
the source it came from.

## Considered Options

- **Expose only `max`**: rejected — operators who need to bound concurrency usually also need to
  bound how long an idle connection is held, and adding the remaining options later would mean
  re-cutting the same precedence and validation surface.
- **Flat per-entry keys (`maxConnections`, `idleTimeout`, …) instead of a nested `pool` object**:
  rejected — five keys per entry clutters an entry whose meaningful content is `url`, and a nested
  object maps one-to-one onto Bun's options object.
- **Connection URL parameters as the primary mechanism**: rejected as primary — Bun reads only
  snake_case keys, values are seconds, and **any unrecognized key is forwarded to the PostgreSQL
  server as a startup parameter**, so a camelCase typo such as `?idleTimeout=20000` neither works
  nor fails locally. It is kept as a per-URL escape hatch because single-database mode with no
  config file leaves the URL as the only per-database surface.
- **Accept both spellings in URLs (`idleTimeout` and `idle_timeout`)**: rejected — it establishes
  two valid spellings for one setting. pg-mcp recognizes Bun's snake_case URL keys only and rejects
  a near-miss with the correct spelling in the message, rather than letting it leak to the server.
- **`--pool-*` flags ranked below the config `pool` object**: rejected — `--single-database` and
  `--database-url` already treat a CLI flag as the operator's final word, and a flag that silently
  loses to config would be surprising in a one-off run.
- **Milliseconds, to match the existing `ttl` field**: rejected — it costs a conversion at the Bun
  boundary and still leaves URL params in seconds, so the file would disagree with itself anyway.
- **Explicit duration strings (`"30s"`)**: rejected — unambiguous, but adds a parser and diverges
  from how `ttl` is already written.
- **Key the client cache by URL + resolved pool settings**: rejected — two entries sharing a URL
  with different limits would silently open more total connections to that database than
  one-client-per-URL implies. Config validation requires their resolved settings to agree instead.
- **Rebuild the client when pool settings change on auto-reload**: rejected — it closes a client
  with queries in flight. Pool changes require a restart; this is consistent with single-database
  mode, which already disables the config watcher as a lockdown guarantee.
- **Wire up or remove the dormant `ttl` field in this change**: rejected — `ttl` is stored,
  displayed, and settable but never applied (the idle reaper is never started in production). It
  has its own design questions and is tracked as a separate ticket.

## Consequences

- `new SQL(database)` becomes `new SQL({ url, ...resolvedPool })`, so the pool's single
  construction site takes a resolved-options argument and the resolution order becomes real logic
  with test coverage, not an emergent property.
- The config file now mixes duration units: `ttl` in milliseconds, the `pool` timeouts in seconds.
  This is deliberate and documented; `ttl` remains in the separate ticket.
- pg-mcp must parse the connection URL's query string itself. Bun documents no precedence between
  URL parameters and options-object fields, so relying on Bun to arbitrate would leave the order
  undefined; parsing also makes the strict-spelling and near-miss rules possible.
- Pool settings are resolved once at client creation, so edits take effect on restart.
  `pg_db_add`/`pg_db_update` accept `pool` and must say so, since a new entry's client is created
  immediately while an existing entry's settings change is inert until restart.
- `pg_db_list` reports **effective** values, which makes the precedence chain observable in a
  running server — the only practical way to answer "what limit is this database actually under".
- Startup can now fail on configurations that previously ran unnoticed, because pool options in
  env vars and URLs are parsed and validated. Fail-fast was chosen over warn-and-fall-back so
  misconfiguration surfaces at startup rather than as unexplained pool behavior at first query.
- Bun's documentation and its shipped type declarations disagree on what `idleTimeout` does
  (close idle connections after N, versus wait up to N for a connection to become available). We
  expose it either way, but its observable behavior must be verified against a live PostgreSQL
  before it is described in user-facing docs. See
  `docs/research/bun-sql-connection-url-pool-params.md`.

## Sources

- Connection URL parameters, pool settings and defaults —
  <https://bun.com/docs/runtime/sql#connection-url-parameters>
- Pool behavior, lazy opening, `begin`/`reserve` waiting for a dedicated connection —
  <https://bun.com/docs/runtime/sql#connection-pooling>
- `max` default of 10 and the disputed `idleTimeout` comment — `node_modules/bun-types/sql.d.ts`
