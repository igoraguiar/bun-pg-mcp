# 01: Extract shared tool-invocation core

**What to build:** The validation, timing and JSON-envelope logic that today lives inside the CLI runner becomes one injectable function any transport can consume. The CLI keeps behaving byte-for-byte identically; a future transport can hand in its own config/pool dependencies instead of constructing fresh ones per call.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Existing CLI test suite passes unmodified with identical envelope output (tool, durationMs, timestamp, result-or-error shape unchanged)
- [x] Invocation works when dependencies are injected rather than constructed internally, so another mode can reuse it without duplicating pool/config setup
- [x] Zod pre-validation, unknown-tool handling and error-envelope construction still behave exactly as they do through the CLI
- [x] Unit-tested at the extracted seam with injected dependencies (no live database required for the pure cases)

## Answer

Validation / timing / envelope logic is now one injectable function: `src/invoke.ts#invokeTool(toolName, args, { configManager, pool })`. It returns the canonical `ToolEnvelope` (`{ tool, durationMs, timestamp, result|error }`) — exactly one of `result`/`error`, zero `durationMs` on early returns, message-only errors.

- `src/cli.ts#runTool` is now a thin wrapper that constructs a fresh dependency pair per one-shot invocation and delegates to `invokeTool`; its public signature is unchanged and the emitted envelope is byte-for-byte identical (verified by the regression run).
- The handler registry lookup moved to `handlers.getHandler()`; no handler was changed. REST (ticket 03) will call the same `invokeTool` with long-lived deps instead of constructing them per call.
- New seam test suite `tests/invoke.test.ts` drives `invokeTool` with fake injected deps (no DB): unknown-tool envelope, Zod validation-failure envelope (short-circuit before execution), success path asserting credential redaction through `pg_db_list`, and runtime-failure → message-only error envelope.
