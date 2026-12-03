# 03: Tracer bullet — `--mode rest` with authenticated invoke endpoint

**What to build:** A working REST server end-to-end. Starting the tool in rest mode launches an HTTP service whose single protected route accepts `{tool, args}`, executes the named registered tool through the shared invocation core, and answers with the exact CLI JSON envelope. Every request must carry a Bearer token; without one configured the server binds loopback-only by default so an accidental port exposure cannot reach databases on a network.

**Blocked by:** 01 (shared invocation core), 02 (server bootstrap + shutdown)

**Status:** ready-for-agent

- [ ] Rest-mode flags are parsed (`--rest-host`, `--rest-port`, `--api-token`) following the existing per-transport naming convention; main help documents them
- [ ] `POST /api/invoke {tool, args}` returns 200 with the identical envelope shape the CLI produces for the same call
- [ ] Missing, malformed or wrong Bearer tokens get a 401 JSON error body before any handler runs; token comparison is constant-time
- [ ] No token configured → server binds loopback only unless an explicit non-loopback host was requested, printing a stderr warning
- [ ] Unknown tool name → 404; invalid arguments → 400 carrying the Zod validation message inside the envelope; runtime failure → 500 with a message-only envelope (no stack traces or source paths in bodies)
- [ ] Tests use the new black-box seam: full app on an ephemeral port driven by native fetch (no supertest-style dependency); all other mode suites stay green
