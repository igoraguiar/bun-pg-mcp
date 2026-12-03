# Dev Log

Append-only log of accomplishments, newest first. Format: `YYYY-MM-DD HH:MM:SS - description`.

2026-12-03 15:47:57 - REST API mode: resolved tracker tickets 01 & 02 (frontier). Extracted shared tool-invocation core (`src/invoke.ts` `invokeTool(toolName,args,{configManager,pool})`) consumed by CLI; added shared long-lived bootstrap + graceful shutdown (`src/bootstrap.ts` `buildCore`/`installGracefulShutdown`) and wired stdio to it. New seam suites `tests/invoke.test.ts`, `tests/bootstrap.test.ts`; full suite green (101 pass / 0 fail) incl. live-container integration. Next: ticket 03 (REST tracer bullet over the new seams), then 04–07. See `.scratch/rest-api/spec.md`.
