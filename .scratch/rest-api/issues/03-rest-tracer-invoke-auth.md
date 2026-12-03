# 03: Tracer bullet — `--mode rest` with authenticated invoke endpoint

**What to build:** A working REST server end-to-end. Starting the tool in rest mode launches an HTTP service whose single protected route accepts `{tool, args}`, executes the named registered tool through the shared invocation core, and answers with the exact CLI JSON envelope. Every request must carry a Bearer token; without one configured the server binds loopback-only by default so an accidental port exposure cannot reach databases on a network.

**Blocked by:** 01 (shared invocation core), 02 (server bootstrap + shutdown)

**Status:** resolved

## Answer

Implemented test-first as `--mode rest`, executing exclusively through the shared invocation core (no config/db-resolution re-implementation).

New code:
- `src/rest.ts` — thin factory-shaped app builder `createRestApp({configManager,pool,token})`. `POST /api/invoke {tool,args}` delegates execution to `invokeTool`; Bearer auth runs pre-handler via constant-time compare (`safeTokenMatch`, SHA-256 digests + `timingSafeEqual`). Status mapping is transport-neutral: `classifyEnvelope` (in `src/invoke.ts`) yields ok/not-found/bad-request/failure → 200/404/400/500; error bodies are message-only envelopes.
- `resolveBindHost(requestedHost, hasToken)` fails closed: no token + no explicit non-loopback request ⇒ bind `127.0.0.1` + stderr warning; an explicit non-loopback host without a token is honored but warned about exposure; with a token the requested host wins (default `0.0.0.0`).
- `src/index.ts` gains one rest branch using the ticket-02 bootstrap (`buildCore` + `installGracefulShutdown`) so rest shares one long-lived core and clean pooled teardown like stdio.
- `src/args.ts`: added `--rest-host`/`--rest-port`/`--api-token` per the existing per-transport convention; main help documents them. Token source precedence flag > `PG_MCP_API_TOKEN`; never persisted to config.

Tests: new black-box seam `tests/rest.test.ts` builds the app from injected fakes, listens on an ephemeral port, and drives it with native fetch — auth matrix (missing/malformed/wrong/correct), route dispatch, envelope parity vs CLI, four-way status mapping, unknown-tool-vs-validation distinction, redaction assertion, malformed-body 400, plus pure unit tests for `safeTokenMatch`, `resolveBindHost`, and `classifyEnvelope`. `tests/args.test.ts` extended for the three flags.

No tokens or credentials appear in any artifact. Full suite green after this work. Next frontier: ticket 04 (discovery/health endpoints).

- [x] Rest-mode flags are parsed (`--rest-host`, `--rest-port`, `--api-token`) following the existing per-transport naming convention; main help documents them
- [x] `POST /api/invoke {tool, args}` returns 200 with the identical envelope shape the CLI produces for the same call
- [x] Missing, malformed or wrong Bearer tokens get a 401 JSON error body before any handler runs; token comparison is constant-time
- [x] No token configured → server binds loopback only unless an explicit non-loopback host was requested, printing a stderr warning
- [x] Unknown tool name → 404; invalid arguments → 400 carrying the Zod validation message inside the envelope; runtime failure → 500 with a message-only envelope (no stack traces or source paths in bodies)
- [x] Tests use the new black-box seam: full app on an ephemeral port driven by native fetch (no supertest-style dependency); all other mode suites stay green
