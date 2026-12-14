# 03: The remaining pool options, configurable per database

**What to build:** An operator tunes how long connections are held, not just how many. Adding
`idleTimeout`, `connectionTimeout`, `maxLifetime`, or `prepare` to a database's `pool` block
configures that database, and each option falls back **independently** — setting only `max` leaves
the other four at their documented defaults, and a partial block never cancels a sibling option.

Values are in **seconds**, Bun's own unit. This ticket also makes the unit divergence visible where an
operator will hit it: the same entry still carries `ttl` in milliseconds, and that difference is
stated rather than left as a trap.

**Blocked by:** 01 (Pool maximum from the config file, enforced by the real server) — it establishes
the `pool` schema block, the resolver, and the client construction path.

**Status:** ready-for-agent

- [ ] The `pool` object accepts `idleTimeout`, `connectionTimeout`, `maxLifetime` (finite numbers
      of at least 0, seconds; 0 meaning no limit where Bun says so) and `prepare` (boolean); each
      invalid form is rejected with a message naming the key.
- [ ] Each option resolves independently: a block setting only one option leaves the rest on defaults,
      and unit tests cover per-field fallback in both directions.
- [ ] Every effective option reaches the SQL client through the existing resolved-options path; no
      second construction site appears.
- [ ] Unit tests assert each option's documented default is used when unset, and that the resolver
      reports the source for each.
- [ ] An integration test proves the options are accepted by a real PostgreSQL without breaking normal
      query behavior; pass-through assertions only, pending ticket 02 for behavior claims.
- [ ] The seconds-versus-milliseconds difference between the new options and the existing `ttl` field
      is stated in the config example or inline documentation an operator reads when editing it.
