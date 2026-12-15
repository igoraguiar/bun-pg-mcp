# 08: Real-signal graceful-shutdown proof against a live database

**What to build:** The end-to-end proof deferred from ticket 02 (and originally slated for ticket 06): prove that sending a shutdown signal to a running long-lived server mode closes pooled database connections and leaves no lingering idle connections on the real PostgreSQL side. This is the only piece of the REST feature still unproven by an external, observable artifact.

**Blocked by:** None (independent of the docs closer); reuses the container + spawn patterns already present in the repo.

**Status:** resolved

- [x] Spawn `pg-mcp --mode rest` (or another long-lived mode) pointed at a temp config backed by a live PostgreSQL container, with the pool holding at least one open connection (warm it via a request or `/healthz`).
- [x] Before the kill, confirm the connection is visible as idle in the target database (e.g. `SELECT ... FROM pg_stat_activity WHERE state = 'idle' AND pid <> pg_backend_pid()`).
- [x] Send SIGTERM (and/or SIGINT) to the process; assert the process exits cleanly (exit code 0) within a bounded time and does not hang even if close-all throws.
- [x] After exit, re-query `pg_stat_activity`: the previously-idle backend(s) opened by the server are gone — no lingering idle connections remain attributable to it.
- [x] Regression: existing stdio/http/cli suites pass unchanged; this adds no new seam beyond a subprocess spawn over the shared core (`buildCore`/`installGracefulShutdown`).

## Answer

New suite `tests/graceful-shutdown.integration.test.ts` spawns a REAL `--mode rest` process against a live container using only external observation:

1. Free port + temp on-disk config pointing the single db at the live URI; `Bun.spawn(["bun","run",src/index.ts,"--mode","rest","--rest-port",port,"--api-token",token])` with `PG_MCP_CONFIG_PATH` set.
2. Poll `/healthz` until ready; warm exactly one pooled connection via an authenticated `POST /api/invoke {tool:"pg_get_server_version"}` (single-db resolution → sole configured db).
3. Read idle backends for our own database from a throwaway connection (`pg_stat_activity WHERE state='idle' AND datname=current_database()`, closed before return so it never pollutes the set); assert ≥ 1 present before shutdown.
4. `child.kill("SIGTERM")` fired BEFORE awaiting exit; race the numeric `proc.exited` against a bounded timeout and require clean exit code 0 within the window (no hang).
5. After exit, re-read all backends for the db as a pid set and assert none of the recorded pre-kill pids remain — no lingering connections attributable to the server.

Defensive cleanup in `finally` kills any child that did not already exit and removes the temp config. The "does not hang even if close-all throws" sub-case is covered at unit level by `tests/bootstrap.test.ts`; this suite proves the real-signal path end-to-end. Full suite green after this work (**138 pass / 0 fail**), tsc clean, build succeeds.

## Notes

- This is the carry from ticket 02's Answer ("Real-signal end-to-end proof … lands with ticket 06") that was explicitly deferred by user decision when ticket 06 closed (kept 06 scoped strictly to its four REST-over-live-DB boxes).
- Keep it external-behavior-only: drive via spawned process + container introspection; do not reach into pool internals. The mechanism itself is already covered by `tests/bootstrap.test.ts`.
