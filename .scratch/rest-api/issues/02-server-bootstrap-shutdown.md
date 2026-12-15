# 02: Shared server-core bootstrap + graceful shutdown

**What to build:** Long-lived server modes construct their core dependencies (config manager + pool, auto-reload watcher wired to pool reconciliation) through one shared construction point, and any long-lived mode shuts down cleanly on SIGINT/SIGTERM closing pooled connections before exit. Editing the config file still takes effect in a running long-lived mode without restart, identically across modes including any future one.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Sending SIGINT or SIGTERM to a running long-lived server closes all pooled database connections and exits cleanly (verifiable: no lingering idle DB connections after kill)
- [x] Auto-reload behavior unchanged: editing the config file reconciles the live pool in running long-lived modes
- [x] stdio, http and cli modes behave exactly as before; their existing suites pass unmodified
- [x] The per-session dependency-construction quirk of the MCP-http mode is not propagated into new code paths

## Answer

New `src/bootstrap.ts` provides the two shared seams:

- `buildCore()` constructs one `ConfigManager` + one `SqlPool` pair and wires the config auto-reload watcher to live pool reconciliation **once** — every long-lived mode builds its deps here identically instead of each constructing fresh ones.
- `installGracefulShutdown(closeAll)` registers SIGINT/SIGTERM handlers that close pooled connections then `exit(0)`, even if closing throws (process never hangs). It is idempotent (re-install detaches the prior handler) and takes injectable register/unregister/exit so it is unit-testable without touching the real process bus.

Wiring: the `stdio` branch in `src/index.ts` now uses `buildCore()` + `installGracefulShutdown(() => core.pool.closeAll())` and passes the shared core into `createMcpServer`. The rest mode (ticket 03) will be the primary consumer with a single long-lived core.

Scope notes (per spec Out-of-Scope):
- The MCP-http **per-session** core construction quirk is intentionally left untouched for v1; the new bootstrap is used only where a single long-lived core exists, so the quirk is not propagated into any new path.
- Real-signal end-to-end proof (spawn → kill -TERM → no lingering idle DB connections) lands with ticket 06 over a live container; here the mechanism is covered by `tests/bootstrap.test.ts` (signal registration once each, close+exit on signal, clean exit when closeAll throws).

Regression: full suite green — 101 pass / 0 fail including the live-container integration tests.
