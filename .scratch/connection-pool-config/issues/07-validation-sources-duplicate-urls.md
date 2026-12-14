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

**Status:** ready-for-agent

- [ ] Every validation failure names the option and identifies which source supplied the bad value,
      across config file, environment variable, and connection URL.
- [ ] Bounds are enforced uniformly wherever a value originates: maximum connections an integer of at
      least 1; the three timeouts finite numbers of at least 0; prepared statements a boolean.
- [ ] Startup fails rather than warning and continuing; nothing partially comes up with defaults
      substituted.
- [ ] Two entries sharing a connection URL with identical resolved pool settings are accepted, so the
      legitimate aliasing case keeps working.
- [ ] Two entries sharing a connection URL whose resolved settings differ cause startup to fail, naming
      both entries and the conflicting option.
- [ ] Conflicts are detected on **resolved** values, so an environment default clashing with one
      entry's config value is caught the same way as two explicit values.
- [ ] Unit tests cover each invalid shape per source and both the agreeing and conflicting same-URL
      cases.
