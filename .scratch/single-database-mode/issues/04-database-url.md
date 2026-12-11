# 04: `--database-url` runtime fixed database

**What to build:** An operator can serve exactly one database with no config file at all by passing `--database-url <url>`. The flag implies single-database mode, that URL becomes the fixed database, and the flag wins over every other declaration — including an explicit env/config disable — so the URL passed is never silently ignored. The URL is runtime-only and is never written to the config file. The fixed database gets a sensible default pool TTL, the connection string is validated at startup so typos fail before the first query, and the `defaultDatabase` requirement is waived.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** ready-for-agent

- [ ] The main argument parser accepts `--database-url <url>` and validates it as a proper connection string, failing at startup on an invalid value.
- [ ] Passing `--database-url` turns single-database mode on automatically and makes that URL the fixed database.
- [ ] `--database-url` wins over `PG_MCP_SINGLE_DATABASE=false` and over a config `false`.
- [ ] The URL is never persisted to the config file; the config file's `databases` map is ignored while it is supplied.
- [ ] The fixed database supplied via `--database-url` receives a default pool TTL (60000) and the `defaultDatabase` requirement is waived.
- [ ] Credential redaction applies to the supplied URL in every output path.
- [ ] Tests cover the implies-mode behavior, the always-wins precedence, runtime-only persistence, TTL default, and URL validation.