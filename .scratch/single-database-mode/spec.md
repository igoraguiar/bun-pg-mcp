# Single-Database Mode

Status: ready-for-agent

## Problem Statement

pg-mcp is frequently deployed as a locked-down service for a single PostgreSQL database — a hosted MCP endpoint, a CI helper, or a read-only inspector handed to an AI assistant. In that setting the current tool surface is wrong in three ways: the `pg_db_*` tools let the client add, remove, or repoint databases (defeating the lockdown), every tool exposes a `database` parameter the client cannot meaningfully use (noise that invites wrong guesses), and `get_url` leaks host and database name even after credential redaction. There is no supported way to say "serve exactly one database and nothing else."

## Solution

Add an explicit **single-database mode** (see `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`). When enabled, the server exposes only the inspection/query tools bound to one **fixed database**: `pg_db_*` tools and `get_url` are omitted entirely, and no tool or prompt carries a `database` parameter. The mode can be declared three ways with precedence CLI > env > config: a `--single-database` flag, a `PG_MCP_SINGLE_DATABASE` environment variable, or a `singleDatabase: true` config key. A runtime-only `--database-url <url>` argument implies the mode, always wins over every other declaration, and never touches the config file. The mode applies uniformly to all four transports (stdio, HTTP, REST, CLI), disables the config auto-reload watcher, and is surfaced in the startup log and `GET /healthz`.

## User Stories

1. As an operator, I want to enable single-database mode with a config key (`singleDatabase: true`), so that a locked-down deployment is declared in the same file as the databases it serves.
2. As an operator, I want to enable single-database mode with an environment variable (`PG_MCP_SINGLE_DATABASE`), so that I can lock down a container or service unit without editing the config file.
3. As an operator, I want to enable single-database mode with a CLI flag (`--single-database`), so that a single invocation can be locked down without any persistent configuration.
4. As an operator, I want a single, predictable precedence (CLI > env > config) when the three declaration sources disagree, so that I never have to guess which switch won.
5. As an operator, I want an explicit `false`/`0` in the environment variable to override a `true` in the config file, so that I can temporarily disable a mode baked into a shared config.
6. As an operator, I want to pass the connection string at runtime with `--database-url <url>`, so that I can serve exactly one database with no config file at all.
7. As an operator, I want `--database-url` to imply single-database mode, so that one flag is the whole setup.
8. As an operator, I want `--database-url` to be runtime-only and never persisted, so that a CLI flag cannot silently mutate my config file.
9. As an operator, I want `--database-url` to win over every other declaration — including an explicit env/config disable — so that the URL I passed is never silently ignored.
10. As an operator, I want the fixed database supplied via `--database-url` to get a sensible default pool TTL, so that I don't have to configure one for a throwaway URL.
11. As an AI agent (MCP client), I want the `pg_db_*` tools to be absent from the tool list, so that I cannot add, remove, update, or reload database configurations.
12. As an AI agent, I want `get_url` to be absent, so that connection details (even redacted) are not exposed to the model.
13. As an AI agent, I want the `database` parameter removed from every tool schema, so that I never see a parameter I cannot use and never waste a round-trip on it.
14. As an AI agent, I want the `gen_types` prompt to drop its `database` argument, so that prompt-driven type generation targets the fixed database without me specifying it.
15. As an operator, I want the server to refuse to start when `defaultDatabase` is unset or names a missing entry, so that a misconfigured lockdown fails loudly instead of serving the wrong database.
16. As an operator, I want extra configured databases to remain in the config but unreachable while the mode is on, so that switching back to multi-database mode later requires no config surgery.
17. As an operator, I want the `POSTGRES_URL` bootstrap (no config file present) to also write `defaultDatabase`, so that an env-var-only single-database setup works out of the box.
18. As an operator, I want the config auto-reload watcher disabled in single-database mode, so that the fixed database's identity cannot change underneath a running session.
19. As an operator, I want a restart to be the only way to change the fixed database's URL or TTL, so that the lockdown guarantee is absolute.
20. As an operator tailing logs, I want one startup line naming the mode and the fixed database, so that I can confirm the lockdown at a glance.
21. As an operator running health checks, I want `GET /healthz` to report the mode, so that orchestrators can verify the lockdown without secrets.
22. As a CLI user, I want `--database` to be rejected with a clear error in single-database mode, so that I get immediate feedback instead of a silently ignored flag.
23. As an HTTP client, I want `pg_db_*` and `get_url` invocations answered as unknown tools (404), so that the lockdown is enforced on the REST surface exactly as on MCP.
24. As an HTTP client, I want a `database` argument in an invoke body rejected as invalid arguments, so that stale clients fail fast with an actionable message.
25. As a security-conscious operator, I want the mode to apply uniformly across stdio, HTTP, REST, and CLI, so that there is no transport through which the lockdown can be bypassed.
26. As an operator, I want credential redaction to keep working identically for the fixed database's URL in every output path, so that no response leaks secrets.
27. As an existing multi-database user, I want behavior to be byte-for-byte unchanged when the mode is off, so that this feature carries no regression risk.
28. As an agent maintainer, I want the precedence and catalog-derivation logic in one pure module, so that the trickiest rules are tested once at the highest seam.
29. As a developer reading `--help` or the printed skill document, I want the new flags and the mode documented, so that discovery requires no external docs.
30. As an operator, I want the fixed database's URL validated as a proper connection string when passed via `--database-url`, so that typos fail at startup rather than at first query.

## Implementation Decisions

- **One new pure module ("mode")** with two I/O-free functions, per the confirmed seam:
  - `resolveMode(cliArgs, env, config)` → `{ singleDatabase: boolean, fixedDatabaseUrl?: string }`. Precedence: `--database-url` present → mode on, URL wins over everything (including explicit env/config disable); else CLI `--single-database` flag; else env var (explicit `false`/`0` disables, overriding config); else config `singleDatabase`.
  - `deriveToolCatalog(mode)` → the mode-aware tool list: in single-database mode, drop `pg_db_list`, `pg_db_add`, `pg_db_update`, `pg_db_remove`, `pg_db_reload`, and `get_url`; strip the `database` field from every remaining tool's Zod schema; the `gen_types` prompt likewise loses its `database` argument.
- **Config schema**: add optional `singleDatabase: boolean` (default false) to the existing config schema; Zod-validated like every other key. No other schema change.
- **Fixed database resolution**: in single-database mode the fixed database is `defaultDatabase`, which must be set and must name an existing entry — even when exactly one database is configured. Violation is a startup error. With `--database-url`, the fixed database is that URL with a default TTL of 60000 and the `defaultDatabase` requirement is waived; the config file's `databases` map is ignored.
- **Bootstrap**: when no config file exists and `POSTGRES_URL` is set, the generated config now also sets `defaultDatabase: "default"`.
- **Watcher**: the config auto-reload watcher is not started in single-database mode (all transports). Config changes require a restart.
- **Tool registration**: the MCP server factory, CLI help/runner, and REST tool list all derive their surface from the mode-aware catalog instead of the static registry, so the four transports cannot drift. The static registry remains the source of truth for full-mode behavior.
- **CLI**: `--database` passed in single-database mode is a hard error with a clear message. New main-parser flags: `--single-database` (boolean) and `--database-url <url>` (string, validated as a connection string).
- **REST**: `/healthz` gains a mode indicator (no secrets). Unknown-tool 404 and invalid-arguments 400 mappings are inherited unchanged from the existing envelope classification.
- **Observability**: one startup log line — `single-database mode: fixed database '<name>'` (or the URL's database name when supplied via `--database-url`, credentials redacted).
- **Docs**: main help output and the printed agent skill document both describe the mode, the three declaration sources, precedence, and `--database-url` (including the argv-visibility caveat).
- **ADR respected**: `docs/adr/0001-single-database-mode.md` records the rejected alternatives (implicit single-db detection, fail-fast on multiple databases, keeping the watcher, keeping `get_url`, persisting the URL) — do not revisit them during implementation.

## Testing Decisions

Good tests assert external behavior only: given inputs (args, env, temp config files, HTTP requests), they assert outputs (resolved mode, catalog shape, status codes, envelopes, log/healthz content) — never internal wiring.

- **New seam — the pure mode module** (prior art: the main-args parser unit suite): the full precedence matrix (all three sources on/off combinations, `--database-url` beating an explicit disable, env `false` semantics), and catalog derivation (omitted tools, stripped `database` fields, `gen_types` prompt shape) for both modes.
- **Existing seam — main-args parser** (prior art: args test suite): extended for `--single-database` and `--database-url`, including unknown-flag tolerance.
- **Existing seam — ConfigManager** (prior art: config test suite with temp config files): `singleDatabase` key validation, bootstrap writing `defaultDatabase`, and watcher-not-started behavior in single-database mode.
- **Existing seam — REST black-box over real sockets** (prior art: REST integration suite): `pg_db_*`/`get_url` → 404, `database` arg → 400 invalid-arguments, `/healthz` mode indicator, and a successful invoke against the fixed database.
- **Existing seam — CLI runner** (prior art: CLI test suite): `--database` rejected in single-database mode; help output lists the new flags.
- **Live-database integration subset** (following the existing container-based pattern): a `pg_execute_query` against the fixed database succeeds and read-only enforcement is unchanged; redaction holds for the fixed database's URL.
- No behavioral tests for stdio/http beyond regression runs of existing suites; the MCP surface is covered through the shared catalog derivation.

## Out of Scope

- Per-transport mode divergence (the mode is a process property).
- Persisting `--database-url` into the config file.
- Changing multi-database resolution rules when the mode is off.
- Changing read-only query enforcement, credential redaction mechanics, or the envelope contract.
- Changing the MCP-http per-session instance model.
- TLS/mTLS/OIDC, rate limiting, pagination, or streaming (unchanged from prior specs).
- A CLI flag for the fixed database's TTL (default 60000 only).
- Hot-swapping the fixed database at runtime (restart is the only path, by design).

## Further Notes

- Terminology is canonical in `GLOSSARY.md`: **single-database mode** and **fixed database**. Use these words in code, docs, and error messages; avoid "fixed connection mode" and "locked mode".
- `--database-url` puts credentials in argv, visible via `ps`; the env var remains the safer channel for secrets. This is documented, not prevented (ADR-0001, Consequences).
- Env var parsing convention: any value other than explicit falsy (`false`, `0`, empty) enables the mode; follow the existing `PG_MCP_API_TOKEN`-style env handling for consistency.
- The mode-aware catalog must be derived once per process (or per server instance) and kept stable for the process lifetime — the tool surface must not change mid-session, which is precisely why implicit content-based detection was rejected (ADR-0001).