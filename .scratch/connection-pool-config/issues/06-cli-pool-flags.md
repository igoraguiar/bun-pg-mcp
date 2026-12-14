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

**Status:** resolved

- [x] Each flag sets its option as the highest-priority source, verified per option by unit tests,
      including a flag winning over a config value, a URL parameter, and an environment variable.
- [x] Flags are parsed by the existing argument parser and reach the resolver as inputs; no mode
      re-implements parsing.
- [x] A flag supplied without a config file (runtime connection-string usage) takes effect.
- [x] An invalid flag value fails at startup naming the flag, consistent with the other sources.
- [x] Existing behavior is unchanged when no pool flag is passed; every pre-existing argument-parsing
      test still passes.
- [x] Flags are visible in the process arguments, consistent with how the project already documents
      flag visibility.

## Answer

Implemented test-first at the resolver seam, then threaded through every transport and the single
client-building funnel.

**Resolver** — `src/pool-config.ts`: new `PoolCliArgs` (raw string flag values) and `PoolInputs.cli`;
`POOL_CLI_FLAGS` maps each option to its flag (`pool-max`, `pool-idle-timeout`,
`pool-connection-timeout`, `pool-max-lifetime`, `pool-prepare`). `parseCliPool` validates every present
flag through the same `parsePoolString` used by env and URL, so bounds match and errors name the option
and the flag (e.g. `command-line flag --pool-max`). Precedence per field is now
`cli > config > URL > env > default`; `PoolSource` gains `"cli"`. `validatePoolConfiguration` validates
CLI flags even when no database is configured, so a bad flag fails startup.

**Argument parser** — `src/args.ts`: `parseMainArgs` registers all five flags (string values, consuming
the next argv entry), exposes them as `MainArgs.pool`, and keeps existing parsing intact. `parseCliArgs`
skips the pool flags so tool arguments never absorb them.

**Threading** — `buildCore` accepts `pool` CLI inputs, validates them, stores them as `core.poolCli`, and
passes them to the config-watcher `reconcile`. `ServerCore` carries `poolCli`; `createMcpServer`,
`createRestApp`/`invokeTool`, and `clientForDatabase` thread it to every handler and to `resolvePool`
(`{ env: process.env, cli: poolCli }`). `runTool` receives `pool` for CLI mode. HTTP sessions get the
flags from the main parser. No mode re-implements flag parsing.

**Tests** — `args.test.ts` covers all five flags, defaults, and coexistence with existing flags.
Resolver tests cover each flag's value/source, each flag beating config + URL + env for its option, full
per-field chain mixing, every malformed shape naming its flag, and invalid flags not being masked by
config. Bootstrap tests cover invalid-flag startup failure and `core.poolCli` propagation. An integration
test runs two concurrent 1s queries through an in-memory fixed database (no config file) with
`poolCli: { max: "1" }` and observes serialization (~2s), proving the flag reached Bun via the runtime
connection-string path. Existing suites all pass.

**Docs** — `--help`, `--skill` output, and README document the five flags, units, top precedence, and
argv visibility via `ps`.
