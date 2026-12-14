# 05: Pool options in the connection URL, strictly spelled

**What to build:** An operator running single-database mode with **no config file** puts pool options
in the connection URL's query string — the URL is the only per-database configuration they have. These
rank below the config file and above the environment: config value > URL parameter > environment
default > built-in default.

Spelling is strict and the footgun is closed. Bun reads only its own snake_case keys and forwards every
unrecognized query key to the PostgreSQL server as a startup parameter, so a camelCase option in a URL
neither works nor fails locally — it goes over the wire and is misunderstood or refused. pg-mcp
recognizes only Bun's snake_case pool keys, and rejects a recognizable near-miss with a message naming
the correct spelling and the seconds unit. Unrelated keys such as `application_name` or
`search_path` still pass through untouched, so legitimate server configuration keeps working.

**Blocked by:** 04 (Environment-variable defaults for every pool option) — the URL level slots between
two levels that must exist before its position in the chain is meaningful and testable.

**Status:** resolved

- [x] The five options are readable from the URL query string using Bun's snake_case spellings, and
      they override environment defaults while losing to a config-file value, verified by unit tests.
- [x] pg-mcp parses the query string itself rather than delegating to the client, so the precedence
      chain is enforced by our code and not left undefined.
- [x] A camelCase near-miss such as an idle timeout written in camelCase is a startup error naming the
      correct spelling and the seconds unit; the same for a recognizable misspelling.
- [x] Non-pool query keys are left exactly as they are and still reach the server as startup
      parameters.
- [x] Malformed pool values in a URL (non-numeric count, negative timeout) fail at startup naming the
      key and identifying the connection URL as the source.
- [x] URL-derived credentials are not newly exposed: redaction behavior on connection strings stays
      unchanged, and no new output prints the full URL.
- [x] Unit tests cover each accepted key, each near-miss rejection, pass-through of unrelated keys, and
      the precedence position in both directions.

## Answer

Implemented test-first in the pure resolver, with sanitization at the single construction site.

**URL parser** — `src/pool-config.ts` parses the connection URL query string itself (no `URLSearchParams`
re-serialization of unrelated keys): recognized Bun snake_case keys (`max`, `idle_timeout`,
`connection_timeout`, `connect_timeout` alias, `max_lifetime`, `prepare`) are parsed with the same
string validation as environment variables, removed from the sanitized URL returned by
`stripPoolQueryParams`, and reported with source `"url"`. Unrelated query segments are kept byte-for-byte
in original order so Bun still forwards them as server startup parameters. `resolvePool` slots URL values
between config and env per field: `config > URL > env > default`.

**Strict spelling** — any non-pool key that normalizes (case/separators stripped) to a pool option name,
including camelCase (`idleTimeout`, `maxLifetime`), alternate count names (`maxConnections`,
`maximum`), `prepared`, or a small edit-distance misspelling (`idle_timout`), throws an error naming the
correct spelling and its unit (seconds for durations). Unrelated PostgreSQL parameters (`application_name`,
`search_path`, `statement_timeout`, `options`, …) pass through untouched. Malformed values throw naming
the option, the URL key, and the connection URL as source — never printing the URL or credentials.

**Construction site** — `SqlPool.get` passes the stripped URL to `new SQL({ url, ...poolOptions })`, so Bun
cannot re-arbitrate precedence from the URL while the cache key remains the original URL. Startup
validation (`validatePoolConfiguration`) parses every entry's URL after config load, so bad values and
near-misses fail startup on every path.

**Tests** — resolver unit tests cover each accepted key (including the `connect_timeout` alias and
`prepare`), URL overriding env and losing to config, full per-field chain mixing, each near-miss form,
every malformed value shape, no credential leakage, and exact pass-through/preservation via
`stripPoolQueryParams`. Bootstrap tests prove malformed URL values and camelCase near-misses fail
startup.

**Docs** — README gains a "Pool Options in the Connection URL" section with spellings, units, precedence,
strict-spelling rationale, and pass-through behavior.
