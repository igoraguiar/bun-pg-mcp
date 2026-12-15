# 08: Effective pool values in the tool surface

**What to build:** Two gaps in the tool surface close.

An operator asks "what limit is this database actually under?" `pg_db_list` answers it by showing the
**effective** value of every pool option per database — after the whole precedence chain resolves —
including values that came only from an environment variable or the connection URL. Showing raw
configured values would hide exactly the contribution that is hardest to reason about.

Databases added at runtime become configurable: `pg_db_add` and `pg_db_update` accept a `pool`
block, following the existing precedent that per-database fields are settable through the tools.
Because a new entry's client is created immediately but an existing entry's settings are inert until
the client is rebuilt, `pg_db_update` says so instead of implying the change is live.

**Blocked by:** 06 (Command-line pool flags, top of the chain) — displaying effective values means
resolving the full chain, and the acceptance tests want all four sources to exist.

**Status:** resolved

- [x] `pg_db_list` shows, for each database, the effective value of all five pool options, sourced
      from the resolver rather than re-derived inside the handler.
- [x] Values contributed only by an environment variable or a URL parameter appear, proving the display
      reflects resolution and not the config file.
- [x] `pg_db_add` and `pg_db_update` accept a `pool` block and persist it, validating it with the
      same bounds as the config file.
- [x] Adding a database with a `pool` block takes effect for that new client immediately.
- [x] Updating pool settings on an already-connected database returns a response stating the change is
      not effective until that client is rebuilt, and does not drop the connection.
- [x] Behavior is identical across the tool transports, since handlers are shared; existing tool tests
      still pass and the tool schemas describe the new field.
- [x] Tool tests cover effective-value display, settable `pool` on add and update, and the rebuild
      notice.

## Answer

Implemented at the shared tool-handler seam, so MCP, REST and CLI inherit the same behavior.

**`pg_db_list`** — returns `pool` with all five effective options and `poolSources` with per-option
provenance, both produced by `resolvePool(db, { env: process.env, cli: poolCli })` inside the handler
(no precedence re-derivation). Values contributed only by env vars, URL params or CLI flags are included.

**`pg_db_add` / `pg_db_update`** — schemas accept `pool: PoolSchema.optional()` (the exact schema used
by the config file, so bounds match). `pg_db_add` persists the block and immediately reconciles with
`{ env, cli: poolCli }`, creating the new client with resolved settings (an added `SqlPool.hasClient`
helper exposes cache presence). `pg_db_update` merges a partial `pool` block into the existing block
(also in `ConfigManager.updateDatabase`), validates the prospective config including same-URL agreement
before saving, keeps the live client untouched, and returns a `notice` stating the change is not
effective until the client is rebuilt (restart) only when the database was already connected.

**Tests** — new `tests/handlers.test.ts` covers effective display from config/URL/env/defaults with
sources, CLI flags reaching `pg_db_list`, add with pool persistence + immediate client, add/update
rejection of invalid pool shapes with config unchanged, update merge + rebuild notice + same live client
identity, no notice for a not-yet-connected database, and schemas exposing `pool`. An integration test
adds a database with `pool: { max: 1 }` and observes two concurrent 1s queries serialize (~2s), proving
the new client's pool settings took effect immediately. `tests/invoke.test.ts` updated for the richer
`pg_db_list` shape.

**Docs** — README tool reference updated for `pg_db_list`, `pg_db_add`, and `pg_db_update` including
pool fields, effective display, merge behavior, and the rebuild notice.
