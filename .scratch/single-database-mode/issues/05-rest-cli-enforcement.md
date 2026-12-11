# 05: REST + CLI transport enforcement + healthz

**What to build:** The lockdown holds on every non-MCP transport, not just stdio. On REST, invoking `pg_db_*` or `get_url` is answered as an unknown tool (404), and passing a `database` argument is rejected as invalid arguments (400). On the CLI, passing `--database` in single-database mode is a hard error with a clear message. `GET /healthz` reports the mode so orchestrators can verify the lockdown without secrets. The mode applies uniformly across stdio, HTTP, REST, and CLI — there is no transport through which the lockdown can be bypassed.

**Blocked by:** 02 — Config-declared single-database mode, end-to-end over stdio MCP

**Status:** ready-for-agent

- [ ] REST `/api/invoke` answers `pg_db_*` and `get_url` with the unknown-tool 404 envelope in single-database mode.
- [ ] REST `/api/invoke` rejects a `database` argument with the invalid-arguments 400 envelope in single-database mode.
- [ ] CLI `--database` passed in single-database mode fails with a clear error.
- [ ] `GET /healthz` reports the mode (no secrets) in single-database mode.
- [ ] A successful invoke against the fixed database works over REST, and read-only query enforcement is unchanged.
- [ ] Tests extend the existing REST black-box (real sockets) and CLI runner suites; the mode-aware catalog is the single source for both transports.