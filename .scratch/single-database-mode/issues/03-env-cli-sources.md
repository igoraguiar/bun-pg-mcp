# 03: Env var + CLI flag declaration sources

**What to build:** An operator can enable single-database mode without touching the config file, via the `PG_MCP_SINGLE_DATABASE` environment variable or the `--single-database` CLI flag. The three declaration sources resolve with a single predictable precedence — CLI flag > environment variable > config key — so an operator never has to guess which switch won. An explicit falsy value in the environment (`false`, `0`, empty) disables the mode even when the config file says `true`, allowing a temporary override of a shared config.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** resolved

- [x] The main argument parser accepts `--single-database` (boolean) and tolerates it alongside existing flags.
- [x] `PG_MCP_SINGLE_DATABASE` enables the mode; an explicit falsy value (`false`, `0`, empty) disables it, overriding a config `true`.
- [x] Precedence resolves CLI > env > config, matching the foundation module's rules exactly.
- [x] Enabling via env or CLI produces the same locked-down tool surface as the config-declared mode (omitted tools, stripped `database` params).
- [x] Unit tests extend the main-args parser suite for the new flag and cover the precedence matrix through the foundation module.

## Answer

Resolved on branch `single-database-mode`. The env var and CLI flag now declare single-database mode without touching the config file, resolving with the locked precedence CLI > env > config. The precedence *rules* and falsy-env semantics already live in the foundation module (`src/mode.ts`, ticket 01) — this ticket is pure wiring.

**Changes**

- `src/args.ts` — `parseMainArgs` accepts `--single-database` (boolean): added to `knownFlags`, the `parseArgs` options, and the `MainArgs` type. Generalized the `--version` "don't consume the next argv entry" special case into a `booleanFlags` set so a boolean flag never swallows a following entry.
- `src/bootstrap.ts` — `buildCore(cli: ModeCliArgs = {})` now resolves the mode with `resolveMode(cli, process.env, config)`, threading the CLI flag and environment variable into the foundation module.
- `src/index.ts` — stdio + rest branches pass `{ singleDatabase: args.singleDatabase }` to `buildCore`.

**Verification**

- `tests/args.test.ts` (+5): the flag defaults to false, parses, and is tolerated alongside existing and unknown flags.
- `tests/bootstrap.test.ts` (+4; harness now saves/restores `PG_MCP_SINGLE_DATABASE` and passes CLI args): CLI flag → mode on; env var → mode on; explicit falsy env disables over a config `true`; CLI beats an explicit falsy env.
- The full precedence matrix stays in `tests/mode.test.ts` (foundation module) — not re-tested here; the bootstrap tests verify the *wiring*, not the rules.
- Full suite **189 pass / 0 fail**, `tsc --noEmit` clean. Mutation-tested: dropping `--single-database` from `knownFlags` (4 args tests red), ignoring the CLI source (2 CLI tests red), ignoring the env source (2 env tests red).
- Throwaway stdio smoke test: `--single-database` → 8 tools + log line; `PG_MCP_SINGLE_DATABASE=true` → 8 tools + log line; `=false` / no source → 14 tools, no log.

**Notes**

- `booleanFlags` is defensive: it only changes behavior for a stray non-flag entry after a boolean flag (an unrealistic invocation); the core flag behavior is fully tested.
- REST/HTTP still serve the full surface in mode until ticket 05; `buildCore` already resolves + validates + skips the watcher for rest mode.