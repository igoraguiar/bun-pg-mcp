# 06: User-facing docs (help + skill document)

**What to build:** Discovery requires no external documentation. The main help output and the printed agent skill document both describe single-database mode: what it does, the three declaration sources (config key, environment variable, CLI flag), their precedence, and the `--database-url` runtime argument — including the caveat that a URL in argv is visible via `ps`, so the environment variable remains the safer channel for secrets.

**Blocked by:** 02 — Config-declared single-database mode, end-to-end over stdio MCP; 03 — Env var + CLI flag declaration sources; 04 — `--database-url` runtime fixed database

**Status:** ready-for-agent

- [ ] The main help output documents `--single-database` and `--database-url` and describes single-database mode.
- [ ] The printed agent skill document describes the mode, the three declaration sources, and their precedence.
- [ ] The skill document notes the argv-visibility caveat for `--database-url` and points to the env var as the safer secret channel.
- [ ] Documentation uses the canonical glossary terms (single-database mode, fixed database), not "fixed connection mode" or "locked mode".