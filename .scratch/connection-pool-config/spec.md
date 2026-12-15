# Connection Pool Configuration

Status: ready-for-agent

## Problem Statement

Every database pg-mcp serves is reached through a Bun `SQL` client, and that client owns a pool of
TCP connections to the database, capped at a maximum number of concurrent connections. Today that
cap is invisible and untouchable: pg-mcp builds the client from a bare connection string, so every
database silently inherits Bun's default of ten concurrent connections. An operator serving a
large schema to a chatty AI client, or sharing a small PostgreSQL instance with other workloads,
has no supported way to raise throughput or bound the load pg-mcp puts on the server. There is no
config key, no environment variable, no flag, and no way to see what limit a running server is
actually using.

Operators also have no way to bound *how long* those connections are held: idle timeout, connection
timeout, and maximum connection lifetime are equally unreachable, so a deployment cannot say "drop
idle connections after half an hour" or "recycle connections every hour".

## Solution

Expose Bun's five connection-pool options — **maximum connections**, **idle timeout**, **connection
timeout**, **maximum connection lifetime**, and **prepared statements** — as configuration, with one
**pool** block per configured database (see `docs/adr/0002-connection-pool-configuration.md`).

A database entry gains an optional `pool` object whose five fields are each optional, so setting one
option never requires restating the others. Each option resolves independently through a single
precedence chain, highest first: **CLI flag > config `pool` object > connection-URL query parameter
> environment variable > Bun's default**. The CLI flags (`--pool-max`, `--pool-idle-timeout`,
`--pool-connection-timeout`, `--pool-max-lifetime`, `--pool-prepare`) sit at the top because a flag
is the operator's final word, matching how single-database mode's flags already behave. The URL
query parameters exist because single-database mode with no config file leaves the connection URL as
the only per-database surface.

Timeouts and lifetimes are expressed in **seconds**, Bun's own unit. Invalid values, and pool options
misspelled or mis-cased in a connection URL, **fail fast at startup** with a message naming the key
and the source it came from. Pool settings are resolved when a database's client is created, so
changes take effect on **restart** — never by dropping connections under a running query.

The tool surface follows: `pg_db_list` reports the **effective** value of every pool option per
database (after precedence resolves), which is the only practical way to answer "what limit is this
database actually under?", and `pg_db_add`/`pg_db_update` accept a `pool` block so databases added at
runtime are configurable too.

## User Stories

1. As an operator sharing a PostgreSQL instance with other applications, I want to cap the maximum
   number of concurrent connections pg-mcp may open to a database, so that pg-mcp cannot starve the
   server of connections.
2. As an operator serving a large schema to a chatty AI client, I want to raise the maximum above
   Bun's default of ten, so that concurrent tool calls are not queued behind a small limit.
3. As an operator, I want to set a database's pool options in the config file as a `pool` block on
   that database's entry, so that pooling is declared beside the database it applies to.
4. As an operator, I want every field inside `pool` to be optional, so that I can set `max` alone
   without restating four values I do not care about.
5. As an operator, I want each pool option to fall back independently, so that a `max` in the config
   and an idle timeout in the environment both take effect rather than one block cancelling the
   other.
6. As an operator, I want a global environment variable for each pool option
   (`PG_MCP_POOL_MAX`, `PG_MCP_POOL_IDLE_TIMEOUT`, `PG_MCP_POOL_CONNECTION_TIMEOUT`,
   `PG_MCP_POOL_MAX_LIFETIME`, `PG_MCP_POOL_PREPARE`), so that a whole deployment can be tuned
   without editing the config file.
7. As an operator, I want an environment-level value to act as a **default** rather than a ceiling,
   so that one database can exceed the fleet-wide default when it has a good reason.
8. As an operator, I want a per-database `pool` value to win over the environment variable, so that
   the more specific setting always beats the general one.
9. As an operator running a one-off command, I want a CLI flag for each pool option, so that a single
   invocation can be tuned with no persistent configuration at all.
10. As an operator, I want CLI flags to outrank the config file, so that an explicit flag I typed is
    never silently overridden by configuration I forgot about.
11. As an operator using single-database mode with no config file, I want to put pool options in the
    connection URL's query string, so that the one piece of configuration I have — the URL — can
    carry them.
12. As an operator, I want URL pool keys spelled the way Bun spells them (`max`, `idle_timeout`,
    `connection_timeout`, `max_lifetime`, `prepare`), so that what I write matches Bun's documented
    connection-string syntax.
13. As an operator, I want a pool option written in the wrong case in a URL (`?idleTimeout=20`)
    rejected with a message naming the correct spelling, so that I am not silently sending a pool
    setting to the PostgreSQL server as a startup parameter, where it will be misunderstood or
    refused.
14. As an operator, I want non-pool URL parameters such as `application_name` or `search_path` left
    alone, so that legitimate server configuration still reaches the database.
15. As an operator, I want all duration options measured in seconds, so that pg-mcp's units match
    Bun's and no silent conversion can turn `30` into thirty milliseconds.
16. As an operator, I want that unit stated plainly in the documentation next to the existing
    `ttl` field, so that the milliseconds-vs-seconds difference inside one config file never bites
    me.
17. As an operator, I want an invalid pool value to stop startup with an error naming the key and
    where it came from (config file, environment variable, URL, or flag), so that I can fix the
    mistake immediately instead of debugging odd behavior later.
18. As an operator, I want nonsensical values rejected — a maximum below one, a negative timeout, a
    non-numeric maximum — so that a typo cannot quietly produce a useless pool.
19. As an operator who has configured the same database under two names with conflicting pool
    settings, I want startup to fail and name both entries, so that I am never left guessing which
    entry's settings won.
20. As an operator, I want pool changes to apply on restart, so that editing a value can never close
    a connection out from under a query in flight.
21. As an operator, I want that restart requirement stated in the docs, so that I do not edit a value
    and conclude the setting is broken when it was simply already connected.
22. As an operator, I want `pg_db_list` to show the **effective** pool value for each database, so
    that I can see what a running server is actually using after all four sources resolved, without
    reproducing the precedence in my head.
23. As an operator, I want `pg_db_add` and `pg_db_update` to accept a `pool` block, so that a database
    added at runtime is configurable rather than stuck on defaults.
24. As an MCP client calling `pg_db_update` on an already-connected database, I want the response to
    say that a pool change needs a client rebuild to take effect, so that the tool never implies a
    change is live when it is not.
25. As a developer, I want the resolution logic isolated in one pure module, so that the whole
    precedence chain, URL parsing, and error wording can be tested without a database or a
    filesystem.
26. As a developer, I want the resolved values handed to the SQL client as a single options object,
    so that there is exactly one place where pg-mcp's configuration becomes Bun's configuration.
27. As a developer, I want the resolution to report which source each effective value came from, so
    that `pg_db_list` can display effective values without re-deriving precedence.
28. As a developer, I want a test proving the maximum is actually enforced against a real PostgreSQL,
    so that we know we are configuring Bun's pool and not merely storing our own numbers.
29. As a maintainer, I want the new options documented in the config example, the README, and the
    domain glossary, so that the feature is discoverable by people who never read the ADR.
30. As a maintainer, I want the ADR to record the options we rejected, so that a future contributor
    does not re-litigate milliseconds, both-spellings URL parsing, or live reload without noticing
    the reasoning.

## Implementation Decisions

- **One new pure module, sibling to the mode resolver.** All pool logic lives in a pure resolver
  (working name `pool-config`) exposing something like `resolvePool({ cli, env, entry })`, returning
  the resolved options together with the source of each effective value. It performs no I/O, mirroring
  the existing `resolveMode(cli, env, config)` pattern exactly. This is the single new seam for the
  feature.
- **Schema change.** The per-database entry schema gains an optional `pool` object with five optional
  fields, validated by the existing schema library so config-file validation keeps working unchanged:

  ```ts
  // milliseconds (existing field, unchanged, still not applied)
  ttl?: number
  pool?: {
    max?: number                // integer, >= 1
    idleTimeout?: number        // seconds, >= 0
    connectionTimeout?: number  // seconds, >= 0
    maxLifetime?: number        // seconds, >= 0 (0 = no maximum)
    prepare?: boolean
  }
  ```

  Field names are **camelCase**, matching Bun's options object and the config file's existing style;
  only the URL query-string form is snake_case.
- **Precedence, resolved per field.** CLI flag > config `pool` field > URL query parameter >
  environment variable > Bun's default (`max 10`, `connectionTimeout 30`, `idleTimeout 0`,
  `maxLifetime 0`, `prepare true`). Absence at one level falls through to the next; the chain is
  evaluated per option, never per block.
- **pg-mcp parses the URL query string itself.** Bun documents no precedence between connection-URL
  parameters and options-object fields, so delegating to Bun would leave the order undefined and make
  the chain unenforceable. The parser accepts **only** Bun's snake_case pool keys. A key that is
  recognizably a pool option in the wrong shape (camelCase, or a near-miss spelling) is a hard error
  whose message names the correct spelling and the seconds unit. Every other query key is passed
  through to the connection string untouched, preserving Bun's startup-parameter behavior.
- **Validation fails fast at startup.** Bounds: `max` an integer ≥ 1; the three timeouts finite
  numbers ≥ 0; `prepare` a boolean. Env vars and URL values arrive as strings, so parsing and
  validation apply to them too. The error identifies the key **and its source**, and the process
  refuses to start rather than warning and continuing.
- **Duplicate-URL agreement rule.** The client cache is keyed by connection URL while config entries
  are keyed by name, so two names may share a URL. Config validation requires the *resolved* pool
  settings of entries sharing a URL to be identical, failing startup and naming both entries
  otherwise. This preserves the one-client-per-URL invariant rather than silently multiplying
  connections to one database.
- **Single construction site changes shape.** The SQL client is built from a resolved options object
  (`{ url, ...resolvedPool }`) instead of a bare connection string. The pool class receives resolved
  options per database; the resolution itself stays outside it, in the pure module.
- **Restart-only application.** The existing reconcile-on-config-reload path keeps keying clients by
  URL and does **not** rebuild a client when only its pool settings changed, so in-flight queries are
  never dropped. This is consistent with single-database mode already disabling the config watcher as
  a lockdown guarantee.
- **Tool surface.** `pg_db_list` displays effective (post-resolution) pool values per database.
  `pg_db_add` and `pg_db_update` accept the `pool` block, following the existing precedent that
  per-database fields are settable through the tools; `pg_db_update` on an already-connected database
  notes that the change is not effective until that client is rebuilt. All transports inherit this
  because the tool handlers are shared.
- **CLI flags.** Five `--pool-*` flags, parsed by the existing argument parser and fed into the
  resolver as the top precedence level. As with other flags, they are visible in `ps`.
- **Out of the unit-inconsistency trade-off:** seconds everywhere in the new surface; the pre-existing
  milliseconds `ttl` field is not renamed, retyped, or reinterpreted, and the divergence is
  documented rather than papered over.

## Testing Decisions

- **Test behavior, not internals.** A good test asserts the effective option set, the error raised, or
  the value displayed to a user — not how the resolver stores state or in what order it checks
  sources. Precedence is tested by setting values in different combinations and asserting which one
  wins, never by spying on resolution steps.
- **Primary seam — the pure resolver** (new): full coverage of the precedence chain per field,
  per-field fallback through a partially-specified `pool` block, snake_case URL acceptance, near-miss
  URL rejection, env-var parsing, every validation bound, and the duplicate-URL agreement rule. Prior
  art: the existing mode-resolution unit tests, which exercise a pure resolver with injected CLI
  args, a stubbed environment, and a config object.
- **Schema seam** (existing): the `pool` object's presence, shape, and bounds are validated through
  the existing config schema and config-loading tests, alongside the already-covered `url`/`ttl`
  fields.
- **Integration seam** (existing): against a real PostgreSQL via the existing testcontainers harness,
  at least one test that a configured maximum is genuinely enforced — issue more concurrent queries
  than `max` and observe queuing rather than extra connections — so the feature is proven to configure
  Bun's pool and not merely pg-mcp's own bookkeeping.
- **Tool seam** (existing): `pg_db_list` reports effective values (including values that arrived only
  via environment variable or URL), and `pg_db_add`/`pg_db_update` accept a `pool` block and produce
  the rebuild notice, using the existing tool-invocation tests.
- **CLI seam** (existing): the five new flags are parsed into the resolver's inputs by the existing
  argument-parsing tests, matching how the single-database flags were covered.
- **No new test harness.** Everything rides existing seams except the one pure module.

## Out of Scope

- The dormant per-database `ttl` field and the never-started idle reaper. They stay exactly as they
  are and are tracked as a separate ticket with its own design questions.
- Live application of pool changes via config auto-reload, and any client rebuild triggered by a
  settings change.
- Accepting camelCase pool keys in connection URLs, or introducing duration strings (`"30s"`).
- Exposing Bun's `connection` startup-parameter passthrough or any other client option beyond the
  five pool options.
- Connection-pool metrics, saturation reporting, or wait-time visibility.
- Removing or renaming the `ttl` field, which would break the config format and the tools that set it.
- MySQL and MariaDB adapters; pg-mcp serves PostgreSQL.

## Further Notes

- Primary sources and the reasoning trail are in
  `docs/research/bun-sql-connection-url-pool-params.md`; the decision record is
  `docs/adr/0002-connection-pool-configuration.md`.
- **Unverified behavior to settle during implementation:** Bun's documentation and its shipped type
  declarations disagree on what `idleTimeout` does — close idle connections after N seconds, versus
  wait up to N seconds for a connection to become available. The option is exposed either way, but its
  observable behavior must be confirmed against a live PostgreSQL before it is described in
  user-facing docs or asserted in tests beyond "the value is passed through".
- The strict URL spelling rule exists because Bun forwards unrecognized query keys to the PostgreSQL
  server as startup parameters. A camelCase `idleTimeout` therefore fails *remotely and confusingly*
  rather than locally, which is the specific outcome the near-miss error prevents.
- Raising `max` raises the connection demand on the target server; PostgreSQL's own `max_connections`
  remains the hard external limit and is not managed by this feature.
</content>
