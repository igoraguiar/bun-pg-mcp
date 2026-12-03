# 07: Help, agent skill doc & README polish

**What to build:** The finished REST mode is discoverable everywhere users already look for mode documentation: printed help lists it alongside the existing modes, the printed agent skill document teaches agents how to call the API (endpoints, auth header, examples), and the README documents rest mode — flags, token configuration, fail-closed bind behavior — consistently with how the other modes are presented.

**Blocked by:** 03 (rest tracer bullet), 04 (discovery & health endpoints), 05 (network guards & request logging)

**Status:** resolved

- [x] Main help output documents rest-mode usage in the same format as the existing long-lived server modes
- [x] `--skill` output includes a REST section whose endpoints, auth header and example calls match implemented behavior exactly (no drift)
- [x] README covers rest mode: launch command, flags, token via flag/environment variable, loopback-only default when no token set, endpoint list including discovery and health
- [x] No stale references remain: every documented flag/route/envelope field exists as shipped; out-of-scope items (co-mounting, resource routes) are not advertised

## Answer

Pure documentation — no behavioral code changed.

- **Main help** (`printMainHelp`, src/index.ts): already listed rest usage + `--rest-host/--rest-port/--api-token` with the fail-closed note from ticket 03/05; verified it renders consistently alongside http. No change required for box 1.
- **Skill doc** (`printSkill`, src/index.ts): added a `## REST API Mode` section covering launch command + flags, Bearer auth (`--api-token` / `PG_MCP_API_TOKEN`, never persisted), fail-closed loopback default, all three endpoints (`POST /api/invoke {tool,args}`, `GET /api/tools`, `GET /healthz` unauthenticated), the CLI envelope shape, the four-way status mapping, guard defaults (1 MiB body cap, 30 s invoke timeout), redaction/read-only inheritance, and working curl examples. Verified by running `--mode cli --skill` that output matches implemented behavior exactly (inline code escaped so the template literal stays valid).
- **README**: new self-contained `## REST API Mode` section (launch, flag table, token via flag/env, fail-closed bind, endpoint list incl discovery + health, envelope/status, guards, curl examples). Placed before Available Tools for discoverability.

Every documented flag/route/envelope field was cross-checked against `src/rest.ts` routes + `RestDeps` and the args parser. Out-of-scope items (co-mounting/`--with-rest`, per-tool resource routes) are deliberately not advertised. Full suite green (**137 pass / 0 fail**), tsc clean, build succeeds.
