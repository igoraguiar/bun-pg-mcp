# 04: Discovery & health endpoints

**What to build:** The REST surface becomes self-describing and probeable. Authenticated clients can list every registered tool with its description and argument names derived from registry metadata; orchestrators can hit an open health endpoint that reveals version and database count without leaking secrets.

**Blocked by:** 03 (rest tracer bullet)

**Status:** ready-for-agent

- [ ] `GET /api/tools` behind auth returns name + description + schema-derived argument names for every registered tool, matching what CLI help already prints
- [ ] `GET /healthz` is reachable unauthenticated and returns version plus configured-database count only — no URLs, tokens or other secrets in the body
- [ ] The status-mapping contract holds across all routes: protected routes reject unauthenticated requests, health stays open, error responses keep the envelope shape
- [ ] Verified through the existing HTTP black-box seam
