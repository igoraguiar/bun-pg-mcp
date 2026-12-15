# 06: User-facing docs (help + skill document)

**What to build:** Discovery requires no external documentation. The main help output and the printed agent skill document both describe single-database mode: what it does, the three declaration sources (config key, environment variable, CLI flag), their precedence, and the `--database-url` runtime argument — including the caveat that a URL in argv is visible via `ps`, so the environment variable remains the safer channel for secrets.

**Blocked by:** 02 — Config-declared single-database mode, end-to-end over stdio MCP; 03 — Env var + CLI flag declaration sources; 04 — `--database-url` runtime fixed database

**Status:** resolved

- [x] The main help output documents `--single-database` and `--database-url` and describes single-database mode.
- [x] The printed agent skill document describes the mode, the three declaration sources, and their precedence.
- [x] The skill document notes the argv-visibility caveat for `--database-url` and points to the env var as the safer secret channel.
- [x] Documentation uses the canonical glossary terms (single-database mode, fixed database), not "fixed connection mode" or "locked mode".

## Answer

Resolved on branch `single-database-mode`. This is the last ticket of the single-database-mode feature — all six are now resolved. Pure documentation change (no behavior, no new tests); design authority stays in `.scratch/single-database-mode/spec.md`, `GLOSSARY.md` and `docs/adr/0001-single-database-mode.md`.

**Scope decision (user-confirmed):** document the mode only — the CLI `--help` tool list (`printHelp`/`printToolHelp`) stays on the static registry. In mode it still lists the omitted `pg_db_*`/`get_url` tools; this is a discovery-only inconsistency (execution is enforced via `invokeTool`), accepted by the user rather than made mode-aware.

**Changes**

- `src/index.ts` — `printMainHelp`: added `--single-database` and `--database-url` to the Flags list plus a "Single-database mode" section (what it does, the three declaration sources, precedence CLI > env > config, the `--database-url` runtime argument, the argv-visibility caveat, uniform-across-transports, CLI `--database` hard error, watcher disabled). `printSkill`: the config schema now shows `defaultDatabase` + `singleDatabase`, and a new "## Single-Database Mode" section covers the same ground for agents (including the `gen_types` prompt dropping its `database` argument).
- `README.md` — Features bullet; the Configuration Schema JSON + Fields now document `defaultDatabase` and `singleDatabase` (closing the pre-existing gap noted since ticket 02); a new "## Single-Database Mode" section (declaring the mode, the precedence table, `--database-url` + the argv-visibility caveat, and the behavior notes).

**Verification** — full suite **215 pass / 0 fail** (unchanged; docs-only), `tsc --noEmit` clean, `bun run build` succeeds. Rendered output checked by running `--help` and `--mode cli --skill`. Every documented claim audited against the code (omitted tools, stripped `database` param, `gen_types` arg drop, precedence, falsy-env set, `defaultDatabase` requirement, `--database-url` wins + TTL 60000, CLI hard error, watcher off, `/healthz` `singleDatabase`, argv-visibility). No forbidden terms ("fixed connection mode"/"locked mode"); canonical glossary terms used throughout.

**Note** — the README "## Single-Database Mode" section is a judgement-call addition beyond the literal checklist (which names `--help` + the skill document); it follows the handoff's "bring the README config schema current" and the spec's "discovery requires no external documentation." Kept concise.