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

**Status:** resolved

- [x] A database entry may carry a `pool` object whose `max` must be an integer of at least 1;
      anything else (zero, negative, fractional, non-numeric, wrong type) fails config validation with
      a message naming the offending key.
- [x] `pool` and every field inside it are optional; an entry without them behaves exactly as before.
- [x] A pure resolver takes the configuration inputs and returns the effective pool options plus the
      source of each value, performing no filesystem, network, or database access.
- [x] Unit tests for the resolver: a configured value wins over the default; absence falls through to
      the documented default of ten; the resolver reports where each effective value came from.
- [x] The SQL client is built from a resolved options object carrying the connection URL and the
      effective pool options, at the single existing construction site.
- [x] Integration test against a real PostgreSQL: with a low cap, more concurrent queries than the cap
      complete correctly and never exceed the configured number of simultaneous connections.
- [x] Regression test: a config reload that changes only pool settings leaves the existing client open
      and usable; a database removed from config is still evicted as before.
- [x] Full suite green with the new field present, including every pre-existing test that constructs a
      database entry.

## Answer

Implemented test-first. One pool option now travels from the config file to an enforced connection
limit, establishing the shape the other four options and the other sources layer onto.

**New seam — `src/pool-config.ts`** (pure, sibling to `src/mode.ts`): `resolvePool(entry)` returns
`{ options, sources }` — the effective options plus where each came from (`"config"` or `"default"`).
`sources` is `Record<keyof PoolOptions, PoolSource>`, so adding an option in ticket 03 is a compile
error until both the options and their sources are supplied. Bun's default of ten is stated as a
literal in the module and asserted as a literal in the tests, so the test is not a restatement of the
implementation.

**Schema** — `PoolSchema` on `DbEntrySchema` as an optional `pool` block; `max` is
`z.number().int().min(1).optional()`. Zod *strips* unknown keys, so before this change a misspelled
or invalid `pool` block was silently discarded rather than rejected — the reason the validation tests
write raw JSON rather than going through `saveConfig`.

**Construction site** — `SqlPool.get(url, poolOptions)` builds `new SQL({ url, ...poolOptions })`, the
single point where pg-mcp's configuration becomes Bun's. Options apply only at creation, so a
settings change never rebuilds a client under in-flight queries.

**Handler funnel** — `clientForDatabase(configManager, pool, name)` in `src/handlers.ts` is now the
only path from a config entry to a client: it loads the entry, resolves its options, and hands both
to the pool. It replaced eight duplicated `getConfig` + `pool.get(url)` pairs in the handlers and the
one in `server.ts`'s `gen_types` prompt. Without it the config value would have been resolved and
then dropped at every call site.

**Verification.** Full suite 233 pass / 0 fail (baseline 215), `tsc --noEmit` clean, `bun run build`
succeeds. Integration proof against a real PostgreSQL counts server backends through a separate
`max: 1` sampling connection tagged with its own `application_name`: `max: 2` under four concurrent
queries never exceeded two backends and took two one-second waves; `max: 6` opened six, so the test
is sensitive to the configured number and not merely to "a cap exists". Mutation-checked — dropping
the resolved options at the funnel makes the end-to-end test fail (1330 ms, one wave).

**Two Bun facts the tests depend on**, both learned the hard way and recorded in
`tests/_utils_/backend-counter.ts`: an un-awaited pooled query does not start executing, so the
sampler must run *concurrently* with the workload; and the sampling connection must be excluded from
its own count.

Deferred, unchanged: the dead `ttl` field and the never-started idle reaper.
