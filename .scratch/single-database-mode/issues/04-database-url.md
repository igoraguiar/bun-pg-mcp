# 04: `--database-url` runtime fixed database

**What to build:** An operator can serve exactly one database with no config file at all by passing `--database-url <url>`. The flag implies single-database mode, that URL becomes the fixed database, and the flag wins over every other declaration — including an explicit env/config disable — so the URL passed is never silently ignored. The URL is runtime-only and is never written to the config file. The fixed database gets a sensible default pool TTL, the connection string is validated at startup so typos fail before the first query, and the `defaultDatabase` requirement is waived.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** resolved

- [x] The main argument parser accepts `--database-url <url>` and validates it as a proper connection string, failing at startup on an invalid value.
- [x] Passing `--database-url` turns single-database mode on automatically and makes that URL the fixed database.
- [x] `--database-url` wins over `PG_MCP_SINGLE_DATABASE=false` and over a config `false`.
- [x] The URL is never persisted to the config file; the config file's `databases` map is ignored while it is supplied.
- [x] The fixed database supplied via `--database-url` receives a default pool TTL (60000) and the `defaultDatabase` requirement is waived.
- [x] Credential redaction applies to the supplied URL in every output path.
- [x] Tests cover the implies-mode behavior, the always-wins precedence, runtime-only persistence, TTL default, and URL validation.

## Answer

Resolved on branch `single-database-mode`. `--database-url <url>` now serves exactly one database with no config file at all: the flag implies single-database mode, makes that URL the fixed database, and wins over every other declaration.

**Design decision (user-confirmed):** the fixed URL reaches the tool handlers through an **in-memory synthetic config** on the ConfigManager (`ConfigManager.forFixedDatabase`), so the existing handler resolution path (`resolveDatabaseName` → `getConfig` → `pool.get`) works unchanged. The alternative — threading the mode through `invokeTool` and every handler — was rejected as a larger, riskier diff.

**Changes**

- `src/args.ts` — `parseMainArgs` accepts `--database-url <url>` (a string flag that consumes the next argv entry, so it is deliberately **not** in `booleanFlags`).
- `src/config.ts` — `ConfigManager` takes an optional in-memory `fixedConfig`; `loadConfig` returns it when set, never touching the file. A `forFixedDatabase` factory makes the intent explicit.
- `src/bootstrap.ts` — `buildCore` validates the URL up front (`validateDatabaseUrl`: must parse and carry a `postgres`/`postgresql` protocol; the error omits the URL so credentials never leak), presents it via `createFixedDatabaseConfig` (sole `default` entry, TTL 60000, `defaultDatabase: "default"`), and — because `mode.fixedDatabaseUrl` is set — skips the `defaultDatabase` validation (waived) and logs the database name from the URL (`databaseNameFromUrl`, no credentials).
- `src/index.ts` — stdio + rest pass `databaseUrl: args.databaseUrl`.

**Verification**

- `tests/args.test.ts` (+4), `tests/config.test.ts` (+1: fixed config wins over the file), `tests/bootstrap.test.ts` (+7: implies mode, beats env `false`, beats config `false`, rejects an invalid URL, in-memory config ignores the file, never persisted / needs no config file, log line carries no credentials).
- Full suite **201 pass / 0 fail**, `tsc --noEmit` clean, build succeeds. Mutation-tested: 5 deliberate bugs (drop the flag from `knownFlags`; skip URL validation; always use `resolveFixedDatabase`; file-based ConfigManager; `loadConfig` ignoring `fixedConfig`) — each isolated the right test(s).
- Throwaway stdio smoke test with **no config file**: `--database-url` → 8 inspection tools, no `pg_db_*`/`get_url`, no `database` params, `gen_types` `["schema","tables"]`, log line `fixed database 'mydb'` with no credential leak, and **no config file created**.

**Notes**

- The pool uses one pool-wide TTL (default 60000), so the fixed database's "default pool TTL" is the pool default; the synthetic config's entry also carries `ttl: 60000` for consistency.
- REST/HTTP still serve the full surface in mode until ticket 05.