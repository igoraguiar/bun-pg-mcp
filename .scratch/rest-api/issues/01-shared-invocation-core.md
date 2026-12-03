# 01: Extract shared tool-invocation core

**What to build:** The validation, timing and JSON-envelope logic that today lives inside the CLI runner becomes one injectable function any transport can consume. The CLI keeps behaving byte-for-byte identically; a future transport can hand in its own config/pool dependencies instead of constructing fresh ones per call.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Existing CLI test suite passes unmodified with identical envelope output (tool, durationMs, timestamp, result-or-error shape unchanged)
- [ ] Invocation works when dependencies are injected rather than constructed internally, so another mode can reuse it without duplicating pool/config setup
- [ ] Zod pre-validation, unknown-tool handling and error-envelope construction still behave exactly as they do through the CLI
- [ ] Unit-tested at the extracted seam with injected dependencies (no live database required for the pure cases)
