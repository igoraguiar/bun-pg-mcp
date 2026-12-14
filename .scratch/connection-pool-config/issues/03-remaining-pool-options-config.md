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

**Status:** resolved

- [x] The `pool` object accepts `idleTimeout`, `connectionTimeout`, `maxLifetime` (finite numbers
      of at least 0, seconds; 0 meaning no limit where Bun says so) and `prepare` (boolean); each
      invalid form is rejected with a message naming the key.
- [x] Each option resolves independently: a block setting only one option leaves the rest on defaults,
      and unit tests cover per-field fallback in both directions.
- [x] Every effective option reaches the SQL client through the existing resolved-options path; no
      second construction site appears.
- [x] Unit tests assert each option's documented default is used when unset, and that the resolver
      reports the source for each.
- [x] An integration test proves the options are accepted by a real PostgreSQL without breaking normal
      query behavior; pass-through assertions only, pending ticket 02 for behavior claims.
- [x] The seconds-versus-milliseconds difference between the new options and the existing `ttl` field
      is stated in the config example or inline documentation an operator reads when editing it.

## Answer

All five Bun pool options now resolve per field from the config `pool` block, and the five defaults
are materialized by the resolver so the SQL client always receives a complete options object.

**Resolver** — `src/pool-config.ts`: `PoolOptions` gains `idleTimeout`, `connectionTimeout`,
`maxLifetime`, `prepare`; `resolvePool(entry)` fills each with Bun's documented default
(`max 10`, `idleTimeout 0`, `connectionTimeout 30`, `maxLifetime 0`, `prepare true`) via `??`, so an
explicitly configured `prepare: false` is preserved rather than treated as absent. `sources` still
mirrors every `PoolOptions` key, now reporting `"config"` or `"default"` for each of the five.

**Schema** — `src/config.ts`: `PoolSchema` adds the three timeouts as
`z.number().finite().min(0).optional()` and `prepare` as `z.boolean().optional()`; invalid forms
surface a Zod issue whose path names the key. Unknown keys remain stripped by Zod, as with ticket 01.

**Path unchanged** — no new construction site: `clientForDatabase` → `resolvePool` → `SqlPool.get` →
`new SQL({ url, ...poolOptions })` already carried the whole object.

**Tests** — resolver unit tests cover each option's configured value/source, each documented default,
per-field fallback in both directions (a single-option block leaves the other four on defaults; a
partial block never cancels a sibling), and `prepare: false` surviving resolution. Schema tests cover
accepting all five and zero, and rejecting negative/non-numeric/wrong-type values plus non-finite
numbers, naming the key in every case. The end-to-end integration test loads a full `pool` block from
a real config file, runs queries through `invokeTool` with `prepare: false`, and observes
`idleTimeout: 2` close the server backends — using ticket 02's verified behavior to prove the option
reached Bun rather than merely passing validation. `countClientBackends` was added to the shared
`tests/_utils_/backend-counter.ts` helper for that observation.

**Docs** — README Configuration Schema/Fields/Example now show the `pool` block, state each option's
unit and default, describe `idleTimeout` only as ticket 02 permits, and call out the
seconds-versus-milliseconds split against `ttl`.
