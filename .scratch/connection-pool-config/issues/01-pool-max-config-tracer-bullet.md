# 01: Pool maximum from the config file, enforced by the real server

**What to build:** An operator adds a `pool` block to a database entry in the config file and sets
`max`. From then on pg-mcp never opens more than that many concurrent connections to that database:
issuing more simultaneous queries than the cap queues the extras instead of opening more connections.
The setting is honored end to end — validated on load, resolved to an effective value, and actually
handed to the database client.

This is the tracer bullet for the feature. One pool option travels all the way from config file to
enforced connection limit, establishing the schema block, the pure resolver, and the single point
where pg-mcp's configuration becomes the SQL client's configuration. The other four options and the
other sources are layered on top of this shape.

Also pins the restart semantics: changing only pool settings for an already-connected database must
not rebuild or close that client, so queries in flight survive a config reload.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] A database entry may carry a `pool` object whose `max` must be an integer of at least 1;
      anything else (zero, negative, fractional, non-numeric, wrong type) fails config validation with
      a message naming the offending key.
- [ ] `pool` and every field inside it are optional; an entry without them behaves exactly as before.
- [ ] A pure resolver takes the configuration inputs and returns the effective pool options plus the
      source of each value, performing no filesystem, network, or database access.
- [ ] Unit tests for the resolver: a configured value wins over the default; absence falls through to
      the documented default of ten; the resolver reports where each effective value came from.
- [ ] The SQL client is built from a resolved options object carrying the connection URL and the
      effective pool options, at the single existing construction site.
- [ ] Integration test against a real PostgreSQL: with a low cap, more concurrent queries than the cap
      complete correctly and never exceed the configured number of simultaneous connections.
- [ ] Regression test: a config reload that changes only pool settings leaves the existing client open
      and usable; a database removed from config is still evicted as before.
- [ ] Full suite green with the new field present, including every pre-existing test that constructs a
      database entry.
