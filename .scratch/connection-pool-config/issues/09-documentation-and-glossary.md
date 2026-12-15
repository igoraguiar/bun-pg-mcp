# 09: Documentation, config example, and glossary

**What to build:** An operator who never reads the ADR can discover, use, and not misconfigure this
feature. The README and the example configuration document the `pool` block, all five options with
their units and defaults, the precedence chain in plain words, and the restart requirement. The
milliseconds-versus-seconds split inside a single entry is called out where it will be hit, not buried.

Domain vocabulary joins the project glossary so later work and later contributors talk about pooling
consistently.

Documentation accuracy depends on ticket 02: the idle timeout must be described as it actually behaves,
not as one contradictory source claims.

**Blocked by:** 02 (Settle what the idle timeout actually does), 07 (Fail fast naming the source), and
08 (Effective pool values in the tool surface) — wording, error behavior, and the tool surface must be
settled before they are documented.

**Status:** resolved

- [x] The README documents the `pool` block with every option, its unit, its default, and what it
      does, plus the precedence chain and the fact that each option falls back independently.
- [x] The example configuration shows a `pool` block, and the seconds-versus-milliseconds difference
      against the existing `ttl` field is stated explicitly where an operator will read it.
- [x] The connection-URL form is documented with its strict snake_case spelling and seconds unit, and
      warns that a mis-cased key is sent to the server rather than rejected locally.
- [x] The restart requirement is stated where operators will look for it, including that the tools
      reflect it.
- [x] The idle timeout is described using the wording settled by ticket 02; no behavior is asserted that
      ticket 02 did not confirm.
- [x] The domain glossary defines the pooling vocabulary this feature introduces.
- [x] Documentation examples were actually run, not merely written: the example configuration loads and
      a URL-parameter example resolves as described.

## Answer

Documentation now covers the whole feature from the operator's perspective.

**README** — Fields now state per-option resolution and the full precedence chain
(`CLI flag > config pool > URL parameter > env var > Bun default`), independence per field, and
defaults-not-ceilings. The Configuration Example is followed by an explicit note that `ttl` is
milliseconds while every `pool` duration is seconds (and `ttl` does not drive pool idle cleanup),
plus the restart-only pool change rule and that `pg_db_list` shows effective values and
`pg_db_update` reports the rebuild notice. The URL section has a worked example
(`?max=4&idle_timeout=20`), documents strict snake_case spelling + seconds, the `connect_timeout`
alias, pass-through of server parameters, and explicitly warns that Bun forwards a mis-cased key to
the server rather than rejecting it locally (which is why pg-mcp rejects recognizable near-misses).
The Connection Pooling section was corrected to Bun's real behavior: one cached `SQL` client per
URL, `max` cap/queueing, ticket 02's safe `idleTimeout` wording (closes idle connections after N
seconds; does not bound a caller's wait), legacy `ttl` accepted but not applied, and restart-only
pool changes. Tool docs for `pg_db_list`/`pg_db_add`/`pg_db_update` document effective `pool` +
`poolSources`, the `pool` block, partial merge, and the rebuild notice.

**Skill output** — `src/index.ts` `printSkill` config schema now includes a `pool` block and a short
paragraph on precedence, snake_case URL keys, seconds units, fail-fast validation, and restart
requirement.

**Glossary** — added **Pool options**, **Pool block**, **Pool source**, **Effective pool value**,
**Pool precedence**, **Shared-URL pool conflict**, and **Restart-only pool change**, with _Avoid_
terms for each.

**Examples actually run** — the README Configuration Example JSON was extracted and loaded through
`ConfigManager.loadConfig` + `validatePoolConfiguration`; `default` resolved to
`{max:20, idleTimeout:1800, connectionTimeout:30, maxLifetime:3600, prepare:true}` with sources
`{max:config, idleTimeout:config, connectionTimeout:default, maxLifetime:config, prepare:default}`
and `analytics` to Bun defaults. The URL example resolved to `max:4, idleTimeout:20`; adding
`pool.max: 10` left `max:10` with `idleTimeout:20` from the URL, matching the documented precedence.

This is the last ticket of the connection-pool-config feature: all nine tickets are now resolved.
