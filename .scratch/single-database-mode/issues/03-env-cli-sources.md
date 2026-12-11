# 03: Env var + CLI flag declaration sources

**What to build:** An operator can enable single-database mode without touching the config file, via the `PG_MCP_SINGLE_DATABASE` environment variable or the `--single-database` CLI flag. The three declaration sources resolve with a single predictable precedence — CLI flag > environment variable > config key — so an operator never has to guess which switch won. An explicit falsy value in the environment (`false`, `0`, empty) disables the mode even when the config file says `true`, allowing a temporary override of a shared config.

**Blocked by:** 01 — Foundation: mode resolution + catalog derivation (pure module)

**Status:** ready-for-agent

- [ ] The main argument parser accepts `--single-database` (boolean) and tolerates it alongside existing flags.
- [ ] `PG_MCP_SINGLE_DATABASE` enables the mode; an explicit falsy value (`false`, `0`, empty) disables it, overriding a config `true`.
- [ ] Precedence resolves CLI > env > config, matching the foundation module's rules exactly.
- [ ] Enabling via env or CLI produces the same locked-down tool surface as the config-declared mode (omitted tools, stripped `database` params).
- [ ] Unit tests extend the main-args parser suite for the new flag and cover the precedence matrix through the foundation module.