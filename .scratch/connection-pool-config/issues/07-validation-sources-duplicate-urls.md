# 07: Fail fast naming the source; conflicting same-URL entries

**What to build:** Two failure modes that are currently invisible become loud, immediate, and
explainable.

First, any invalid pool value stops startup with an error naming **the key and the source it came
from** — config file, environment variable, connection URL, or command-line flag — so an operator fixes
the real mistake instead of debugging odd pool behavior at first query. Chosen deliberately over
warn-and-continue: a pool that silently fell back to defaults is exactly the confusion the feature
exists to remove.

Second, the same database configured under two names with **conflicting** pool settings stops startup
and names both entries. Clients are cached per connection URL while entries are keyed by name, so
without this rule one entry's setting would silently win — or the same database would quietly get
multiple clients and open more connections to itself than the operator intended.

**Blocked by:** 05 (Pool options in the connection URL, strictly spelled). Naming a source requires
more than one source to exist; command-line flags add little to this rule, so the work can proceed
beside ticket 06.

**Status:** resolved

- [x] Every validation failure names the option and identifies which source supplied the bad value,
      across config file, environment variable, and connection URL.
- [x] Bounds are enforced uniformly wherever a value originates: maximum connections an integer of at
      least 1; the three timeouts finite numbers of at least 0; prepared statements a boolean.
- [x] Startup fails rather than warning and continuing; nothing partially comes up with defaults
      substituted.
- [x] Two entries sharing a connection URL with identical resolved pool settings are accepted, so the
      legitimate aliasing case keeps working.
- [x] Two entries sharing a connection URL whose resolved settings differ cause startup to fail, naming
      both entries and the conflicting option.
- [x] Conflicts are detected on **resolved** values, so an environment default clashing with one
      entry's config value is caught the same way as two explicit values.
- [x] Unit tests cover each invalid shape per source and both the agreeing and conflicting same-URL
      cases.

## Answer

Implemented test-first at the pure resolver/validator seam, then wired to every startup and reconcile path.

**Uniform validation** — `src/pool-config.ts`: the config `pool` block is now validated inside the resolver (`parseConfigPool`) with the same bounds as env/URL/CLI, so calling the resolver directly with an invalid config value fails naming the option and `config file`. String sources already share `parsePoolString`. Error rendering now handles non-string raw values (`NaN`, `Infinity`, wrong types) and always names option + source.

**Config file errors** — `src/config.ts`: Zod failures are formatted as `path: message` pairs (e.g. `databases.broken.pool.max: ...`) under messages containing "config file", preserving existing `Invalid config`/`Invalid database config` prefixes so prior tests pass. Startup load failures now name the offending option path and identify the config file.

**Same-URL agreement** — `validatePoolConfiguration` resolves every entry once and groups by connection URL; when two entries share a URL it compares all five **resolved** options and throws naming both entry names and each conflicting option with both resolved values (never printing the URL). Identical resolved values from any mix of sources are accepted. `SqlPool.reconcile` calls the validator before mutating so auto-reload/add/update cannot partially apply conflicting settings. Every startup path (buildCore, CLI runTool, HTTP branch) already calls the validator.

**Tests** — resolver tests cover invalid config shapes per option/type/bound; validator tests cover agreeing same-URL aliases, agreement from mixed sources, different URLs with different settings, conflicting config values naming both entries and the option, env-default-vs-config conflict, boolean `prepare` conflict, and URL-vs-config conflict. Config tests assert the load error names the option and config file; bootstrap test asserts a same-URL conflict fails startup naming both entries.

**Docs** — README gains "Pool Validation and Shared URLs" covering bounds, source-named fail-fast errors, and the shared-URL agreement rule.
