# 06: Live-database integration proofs over the REST surface

**What to build:** The security-critical guarantees proven against a real PostgreSQL database — not mocks — through the same endpoints an external client would use: read-only enforcement still blocks writes arriving over the network, credentials are redacted on every response path, and multi-database resolution rules match the other transports exactly.

**Blocked by:** 03 (rest tracer bullet)

**Status:** resolved

- [x] Against a live PostgreSQL container (existing container-based integration pattern/utility), a write attempt via the query tool over REST fails with the read-only enforcement error
- [x] `get_url` and configured-db-list responses returned over REST are credential-redacted identically to CLI/MCP output
- [x] Database resolution parity asserted over REST: single-db optional argument works; multiple databases resolve deterministically exactly as the shared path does; default-database fallback honored
- [x] Read-only introspection tools return correct data through the REST surface against the live database

## Answer

New suite `tests/rest.integration.test.ts` drives the **real** `ConfigManager` (backed by a temp on-disk file) + **real** `SqlPool` against one live PostgreSQL container, reusing only the black-box socket seam from `tests/rest.test.ts`, so Zod validation, name resolution, redaction and READ ONLY transaction enforcement all run un-mocked:

- **Read-only enforcement over the network**: `pg_execute_query` DDL/INSERT arrives at 500 with PG's `cannot execute … in a read-only transaction` guard; a SELECT succeeds.
- **Redaction on every response path**: `get_url` and each `pg_db_list` entry carry the password replaced by `***`; host/db still surface. Single source (`redactCredentials`) is what makes this identical across transports.
- **Resolution parity vs the shared CLI path**: for single-db optional arg, multi-db-without-name, and default-database fallback, the REST envelope payload is compared directly against `invokeTool(...)` (the CLI invocation core) run against the same deps — asserting equivalence rather than hard-coding an expected string.
- **Real data through introspection tools**: seeded table listed via `pg_list_tables`, described via `pg_describe_table`, row-count read back through the query endpoint.

Note: the "Multiple databases … errors" branch of `resolveDatabaseName` is effectively unreachable as written (the fallback always yields a first/default db), so box 3 asserts deterministic-fallback parity instead of an error — matching actual cross-transport behavior.

Deferred per user decision (see follow-up ticket 08): the real-signal end-to-end proof carried from ticket 02 (spawn long-lived mode → SIGTERM/SIGINT → assert no lingering idle DB connections). Full suite green after this work (**137 pass / 0 fail**), incl. live-container tests; build + tsc clean.
