# 08: Real-signal graceful-shutdown proof against a live database

**What to build:** The end-to-end proof deferred from ticket 02 (and originally slated for ticket 06): prove that sending a shutdown signal to a running long-lived server mode closes pooled database connections and leaves no lingering idle connections on the real PostgreSQL side. This is the only piece of the REST feature still unproven by an external, observable artifact.

**Blocked by:** None (independent of the docs closer); reuses the container + spawn patterns already present in the repo.

**Status:** ready-for-agent

- [ ] Spawn `pg-mcp --mode rest` (or another long-lived mode) pointed at a temp config backed by a live PostgreSQL container, with the pool holding at least one open connection (warm it via a request or `/healthz`).
- [ ] Before the kill, confirm the connection is visible as idle in the target database (e.g. `SELECT ... FROM pg_stat_activity WHERE state = 'idle' AND pid <> pg_backend_pid()`).
- [ ] Send SIGTERM (and/or SIGINT) to the process; assert the process exits cleanly (exit code 0) within a bounded time and does not hang even if close-all throws.
- [ ] After exit, re-query `pg_stat_activity`: the previously-idle backend(s) opened by the server are gone — no lingering idle connections remain attributable to it.
- [ ] Regression: existing stdio/http/cli suites pass unchanged; this adds no new seam beyond a subprocess spawn over the shared core (`buildCore`/`installGracefulShutdown`).

## Notes

- This is the carry from ticket 02's Answer ("Real-signal end-to-end proof … lands with ticket 06") that was explicitly deferred by user decision when ticket 06 closed (kept 06 scoped strictly to its four REST-over-live-DB boxes).
- Keep it external-behavior-only: drive via spawned process + container introspection; do not reach into pool internals. The mechanism itself is already covered by `tests/bootstrap.test.ts`.
