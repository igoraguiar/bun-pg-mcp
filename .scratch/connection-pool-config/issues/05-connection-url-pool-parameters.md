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

**Status:** ready-for-agent

- [ ] The five options are readable from the URL query string using Bun's snake_case spellings, and
      they override environment defaults while losing to a config-file value, verified by unit tests.
- [ ] pg-mcp parses the query string itself rather than delegating to the client, so the precedence
      chain is enforced by our code and not left undefined.
- [ ] A camelCase near-miss such as an idle timeout written in camelCase is a startup error naming the
      correct spelling and the seconds unit; the same for a recognizable misspelling.
- [ ] Non-pool query keys are left exactly as they are and still reach the server as startup
      parameters.
- [ ] Malformed pool values in a URL (non-numeric count, negative timeout) fail at startup naming the
      key and identifying the connection URL as the source.
- [ ] URL-derived credentials are not newly exposed: redaction behavior on connection strings stays
      unchanged, and no new output prints the full URL.
- [ ] Unit tests cover each accepted key, each near-miss rejection, pass-through of unrelated keys, and
      the precedence position in both directions.
