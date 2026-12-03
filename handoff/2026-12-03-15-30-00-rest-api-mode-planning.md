# Handoff: REST API Mode for pg-mcp — Planning Complete, Ready to Implement

Date: 2026-12-03 · Project: `/home/igor/ssd/projects/bun/pg-mcp`

## What happened in this conversation

A design cycle was completed to add a fourth execution mode (`--mode rest`) to pg-mcp alongside stdio / MCP-http / cli. Three phases:

1. **Research** — architecture map + deal-breaker/good-to-have/low-priority triage, verified against local sources and bun.com docs (Bun.serve vs Express comparison included its finding: ship v1 on Express; Bun alternative recorded as escape hatch).
2. **Spec** — written via the `to-spec` skill after confirming test seams with the user (one new HTTP black-box seam; generic-invoke route shape; co-mounting deferred).
3. **Tickets** — broken into seven tracer-bullet tickets via the `to-tickets` skill; breakdown and blocking edges approved by the user and published.

All decisions live in the artifacts below — read them first; nothing here duplicates their content.

## Where things stand

| Artifact | Path | State |
|---|---|---|
| Spec | `.scratch/rest-api/spec.md` | `Status: ready-for-agent`, final |
| Tickets 01–07 | `.scratch/rest-api/issues/NN-*.md` | all `Status: ready-for-agent` |
| Git | repo working tree | artifacts are **uncommitted** (`?? .scratch/rest-api/`) |

Dependency graph (frontier = no open blockers):

```
01 shared-invocation-core        ← frontier
02 server-bootstrap-shutdown     ← frontier
03 rest-tracer-invoke-auth       ← blocked by 01+02
04 discovery-health-endpoints    ← blocked by 03
05 network-guards-logging        ← blocked by 03
06 live-db-integration-http-seam ← blocked by 03
07 help-skill-readme-docs        ← closer, blocked by 03+04+05
```

01 and 02 are independent and can be claimed in parallel.

## Suggested next actions for a fresh agent

1. Commit the planning artifacts (spec + tickets) — they are untracked.
2. Pick up the frontier per the tracker convention (`docs/agents/issue-tracker.md`): claim 01 and/or 02 (set `Status: claimed` before work), implement test-first, resolve with an appended `## Answer` section when done.
3. After each ticket lands, re-run the full suite; the spec's Testing Decisions name the exact seams and prior-art files to follow.

## Suggested skills

| Skill | When to use it here |
|---|---|
| `tdd` | Primary mode for tickets 01–06: red-green-refactor against the existing bun:test suites; 06 follows the container-based integration pattern already in the repo |
| `git-commit` | After committing planning artifacts, and after each resolved ticket |
| `code-review` | Before resolving 03 (the tracer bullet is the highest-risk slice) and again at 07 close-out; review against both the spec and the Standards axis |
| `diagnosing-bugs` | If live-DB proofs in 06 fail unexpectedly (connection lifecycle / READ ONLY behavior over the new surface) |
| `clean-code-principles` | During 01/02 prefactors — they touch shared seams consumed by all transports |
| `dev-log` | Append entries as each ticket resolves so progress survives across sessions |

## Context a fresh agent must not rediscover

Key non-obvious facts established during research (all cited inside `.scratch/rest-api/spec.md`):

- The handler registry in the handlers module is the transport-neutral seam — REST executes through it exclusively; never re-implement config access or database resolution (credential-leak risk).
- Express 5's installed router layer forwards rejected promises to error middleware (verified in node_modules source); Bun.serve routing exists on local runtime 1.4.4 but was declined for v1 (consistency + co-mount story), with its dev-mode error-page leak gotcha recorded if that ever changes.
- Known pre-existing gaps deliberately NOT fixed by this feature: dead idle-reaper wiring, MCP-http per-session pool instantiation (do not copy into rest mode).
- No sensitive credentials appear anywhere in these artifacts; token handling is flag/env only and the spec forbids persisting tokens into the config file.
