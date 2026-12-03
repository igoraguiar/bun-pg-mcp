# 05: Network guards & request logging

**What to build:** The network-facing mode gets baseline abuse protection and operability: oversized request bodies are rejected before reaching handlers, query execution cannot hang a worker indefinitely (per-request timeout mapped into the standard error envelope), and each request leaves one structured line on stderr while stdout remains clean.

**Blocked by:** 03 (rest tracer bullet)

**Status:** ready-for-agent

- [ ] An oversized JSON body is rejected with the mapped error status and envelope; it never reaches a handler
- [ ] A slow/hung query hits the per-request timeout and answers with a timeout error inside the envelope instead of hanging
- [ ] Exactly one structured line per request (method, path, status, durationMs) goes to stderr; nothing is written to stdout during serving
- [ ] Normal-size requests behave exactly as in ticket 03 (no regressions in the auth/envelope matrix); verified through the HTTP black-box seam
