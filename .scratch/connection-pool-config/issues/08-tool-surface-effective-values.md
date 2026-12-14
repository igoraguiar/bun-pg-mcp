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

**Status:** ready-for-agent

- [ ] `pg_db_list` shows, for each database, the effective value of all five pool options, sourced
      from the resolver rather than re-derived inside the handler.
- [ ] Values contributed only by an environment variable or a URL parameter appear, proving the display
      reflects resolution and not the config file.
- [ ] `pg_db_add` and `pg_db_update` accept a `pool` block and persist it, validating it with the
      same bounds as the config file.
- [ ] Adding a database with a `pool` block takes effect for that new client immediately.
- [ ] Updating pool settings on an already-connected database returns a response stating the change is
      not effective until that client is rebuilt, and does not drop the connection.
- [ ] Behavior is identical across the tool transports, since handlers are shared; existing tool tests
      still pass and the tool schemas describe the new field.
- [ ] Tool tests cover effective-value display, settable `pool` on add and update, and the rebuild
      notice.
