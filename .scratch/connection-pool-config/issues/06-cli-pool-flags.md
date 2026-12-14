# 06: Command-line pool flags, top of the chain

**What to build:** An operator tuning a single invocation passes `--pool-max`,
`--pool-idle-timeout`, `--pool-connection-timeout`, `--pool-max-lifetime`, or `--pool-prepare` and
they beat everything else — the complete chain becomes **CLI flag > config file > URL parameter >
environment variable > built-in default**, per option. A flag the operator typed is never silently
overridden by configuration they forgot about, matching how the existing single-database flags already
behave as the final word.

Flags apply in every mode that can reach a database, including the no-config-file path where they
combine with a runtime connection string.

**Blocked by:** 05 (Pool options in the connection URL, strictly spelled) — the chain needs its lower
levels in place so the flags' top position is verifiable rather than asserted.

**Status:** ready-for-agent

- [ ] Each flag sets its option as the highest-priority source, verified per option by unit tests,
      including a flag winning over a config value, a URL parameter, and an environment variable.
- [ ] Flags are parsed by the existing argument parser and reach the resolver as inputs; no mode
      re-implements parsing.
- [ ] A flag supplied without a config file (runtime connection-string usage) takes effect.
- [ ] An invalid flag value fails at startup naming the flag, consistent with the other sources.
- [ ] Existing behavior is unchanged when no pool flag is passed; every pre-existing argument-parsing
      test still passes.
- [ ] Flags are visible in the process arguments, consistent with how the project already documents
      flag visibility.
