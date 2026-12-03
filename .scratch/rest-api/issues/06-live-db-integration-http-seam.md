# 06: Live-database integration proofs over the REST surface

**What to build:** The security-critical guarantees proven against a real PostgreSQL database — not mocks — through the same endpoints an external client would use: read-only enforcement still blocks writes arriving over the network, credentials are redacted on every response path, and multi-database resolution rules match the other transports exactly.

**Blocked by:** 03 (rest tracer bullet)

**Status:** ready-for-agent

- [ ] Against a live PostgreSQL container (existing container-based integration pattern/utility), a write attempt via the query tool over REST fails with the read-only enforcement error
- [ ] `get_url` and configured-db-list responses returned over REST are credential-redacted identically to CLI/MCP output
- [ ] Database resolution parity asserted over REST: single-db optional argument works; multiple databases without an explicit name errors listing available names; default-database fallback honored
- [ ] Read-only introspection tools return correct data through the REST surface against the live database
