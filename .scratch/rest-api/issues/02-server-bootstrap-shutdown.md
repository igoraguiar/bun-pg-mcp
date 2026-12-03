# 02: Shared server-core bootstrap + graceful shutdown

**What to build:** Long-lived server modes construct their core dependencies (config manager + pool, auto-reload watcher wired to pool reconciliation) through one shared construction point, and any long-lived mode shuts down cleanly on SIGINT/SIGTERM closing pooled connections before exit. Editing the config file still takes effect in a running long-lived mode without restart, identically across modes including any future one.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Sending SIGINT or SIGTERM to a running long-lived server closes all pooled database connections and exits cleanly (verifiable: no lingering idle DB connections after kill)
- [ ] Auto-reload behavior unchanged: editing the config file reconciles the live pool in running long-lived modes
- [ ] stdio, http and cli modes behave exactly as before; their existing suites pass unmodified
- [ ] The per-session dependency-construction quirk of the MCP-http mode is not propagated into new code paths
