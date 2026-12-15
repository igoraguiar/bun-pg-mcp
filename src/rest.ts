import express, { type RequestHandler, type Request, type Response, type NextFunction } from "express";
import { createHash, timingSafeEqual } from "crypto";
import { invokeTool, classifyEnvelope, type EnvelopeOutcome } from "./invoke.js";
import { listToolCatalog } from "./handlers.js";
import { deriveToolCatalog } from "./mode.js";
import type { ResolvedMode } from "./mode.js";
import type { ConfigManager } from "./config.js";
import type { SqlPool } from "./sql-pool.js";
import type { PoolCliArgs } from "./pool-config.js";

/** Default maximum accepted JSON request body size (1 MiB). */
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/** Default per-request timeout for tool execution over the network (30 s). */
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * One structured entry per HTTP request; serialized as single-line JSON so
 * consumers can parse stderr without buffering full lines.
 */
export interface RequestLogEntry {
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

/** Default sink: one line of single-line JSON on stderr, keeping stdout clean. */
function writeRequestLog(entry: RequestLogEntry): void {
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

/**
 * Dependencies the REST surface needs to execute tools. The config manager and
 * pool are the shared core built once per process (see bootstrap); the optional
 * token gates every protected route.
 */
export interface RestDeps {
  configManager: ConfigManager;
  pool: SqlPool;
  /** Bearer token protecting the API; absent/empty means unauthenticated mode. */
  token?: string;
  /** Server version surfaced on the open health endpoint (no secrets). */
  version?: string;
  /**
   * Resolved mode. The tool list and the invoke path follow the mode-aware
   * catalog, so the single-database lockdown holds on this transport too.
   * Absent means mode off (the full static registry).
   */
  mode?: ResolvedMode;
  /** Maximum accepted JSON request body in bytes; oversized bodies are rejected at parse time (default {@linkcode DEFAULT_MAX_BODY_BYTES}). */
  maxBodyBytes?: number;
  /** Per-request timeout in ms applied to tool execution (default {@linkcode DEFAULT_TIMEOUT_MS}); expiry answers with a failure envelope instead of hanging. */
  timeoutMs?: number;
  /** Sink for the one structured log entry per request; defaults to stderr ({@linkcode writeRequestLog}). */
  logRequest?: (entry: RequestLogEntry) => void;
  /** Raw `--pool-*` flag values, threaded to every tool invocation. */
  poolCli?: PoolCliArgs;
}

const LOOPBACK_HOSTS = new Set(["", "localhost", "127.0.0.1", "::1"]);

/**
 * Compare a supplied bearer token against the configured value using a
 * constant-time comparison so response time never reveals how much of the
 * token matched. Both sides are reduced to fixed-size digests first, which also
 * keeps differing-length tokens safe for `timingSafeEqual`.
 */
export function safeTokenMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Outcome of {@link resolveBindHost}: the concrete bind address plus an optional
 * operator-facing warning meant for stderr.
 */
export interface BindDecision {
  host: string;
  warning?: string;
}

/**
 * Decide the bind address for rest mode from the requested host and whether an
 * auth token is configured. Fails closed: with no token and no explicit
 * non-loopback request the server binds loopback only (and warns). An explicit
 * non-loopback host without a token is honored but warned about exposure. With
 * a token present the requested host wins, defaulting to all interfaces.
 */
export function resolveBindHost(requestedHost: string | undefined, hasToken: boolean): BindDecision {
  if (!hasToken) {
    const explicitNonLoopback = requestedHost !== undefined && !LOOPBACK_HOSTS.has(requestedHost.trim());
    if (explicitNonLoopback) {
      return {
        host: requestedHost!,
        warning: `No API token configured while binding to ${requestedHost}; the REST API will be reachable on the network.`,
      };
    }
    return {
      host: "127.0.0.1",
      warning: "No API token configured; binding the REST API to loopback only.",
    };
  }
  return { host: requestedHost ?? "0.0.0.0" };
}

const OUTCOME_STATUS: Record<EnvelopeOutcome, number> = {
  ok: 200,
  "not-found": 404,
  "bad-request": 400,
  failure: 500,
};

/**
 * Register every REST route on an Express app against the injected core.
 * All tool execution is delegated to the shared invocation core so every
 * transport shares one behavioral surface; discovery reads the registry's
 * public catalog rather than duplicating resolution logic.
 */
function registerRoutes(app: ReturnType<typeof express>, deps: RestDeps): void {
  // The mode-aware catalog is the single source for this transport's surface:
  // in single-database mode the omitted tools are absent from discovery and
  // from the invoke path alike.
  const catalog = deriveToolCatalog(deps.mode ?? { singleDatabase: false });

  // Bearer auth gate for protected routes. When no token is configured it is a
  // pass-through (the server binds loopback-only in that case instead).
  const requireBearer: RequestHandler = (req, res, next) => {
    if (!deps.token) {
      next();
      return;
    }
    const header = req.header("authorization") ?? "";
    const value = /^Bearer\s+(.+)$/i.exec(header.trim())?.[1];
    if (!value || !safeTokenMatch(value, deps.token)) {
      res.status(401).json({ error: "Invalid or missing bearer token" });
      return;
    }
    next();
  };

  // Open health probe for orchestrators: version + configured-database count
  // + the mode indicator only. Deliberately excluded from the Bearer gate so
  // liveness checks need no credentials; nothing that could leak a secret is
  // included (the fixed database's name is not reported — ADR-0001 treats it
  // as sensitive, the same reason `get_url` is omitted).
  app.get("/healthz", async (_req, res) => {
    try {
      const config = await deps.configManager.loadConfig();
      const databaseCount = Object.keys(config?.databases ?? {}).length;
      res.json({
        status: "ok",
        version: deps.version ?? "unknown",
        databaseCount,
        singleDatabase: deps.mode?.singleDatabase ?? false,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to read configuration" });
    }
  });

  // Self-describing discovery behind auth: every tool in the mode-aware
  // catalog with its name, description and schema-derived argument names —
  // same data CLI help prints.
  app.get("/api/tools", requireBearer, (_req, res) => {
    res.json({ tools: listToolCatalog(catalog.tools) });
  });

  app.post("/api/invoke", requireBearer, async (req, res) => {
    const body = req.body as { tool?: unknown; args?: unknown } | undefined;
    const toolName = typeof body?.tool === "string" ? body.tool : null;
    if (toolName === null) {
      res.status(400).json({
        tool: "",
        durationMs: 0,
        timestamp: new Date().toISOString(),
        error: "Request body must be an object with a string 'tool' field.",
      });
      return;
    }
    const args = (body!.args && typeof body!.args === "object" ? body!.args : {}) as Record<string, unknown>;
    // Per-request timeout guard: a slow/hung query answers with a failure
    // envelope instead of holding the worker indefinitely.
    try {
      const envelope = await withTimeout(() => invokeTool(toolName, args, deps), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      res.status(OUTCOME_STATUS[classifyEnvelope(envelope)]).json(envelope);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          tool: toolName,
          durationMs: 0,
          timestamp: new Date().toISOString(),
          error: err instanceof Error ? err.message : "Internal server error",
        });
      }
    }
  });
}

/**
 * Run `work` racing it against a rejecting timer so a slow/hung invocation
 * answers promptly instead of holding the worker indefinitely. The underlying
 * work is not cancelled — it keeps running until its own completion (known v1
 * limitation).
 */
async function withTimeout<T>(work: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, rejectPromise) => {
        timer = setTimeout(() => rejectPromise(new Error(`Query timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build the REST application from injected dependencies and return a ready
 * Express instance. Stays thin: it wires request logging, the JSON body parser
 * (with size guard), delegates route registration to {@link registerRoutes} and
 * installs the final error handler.
 */
export function createRestApp(deps: RestDeps): ReturnType<typeof express> {
  const app = express();
  // One structured line per request on stderr; stdout stays clean for any
  // consumer piping it.
  const logRequest = deps.logRequest ?? writeRequestLog;
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      logRequest({ method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - startedAt });
    });
    next();
  });
  // Oversized bodies are rejected at parse time with a mapped status and
  // message-only body before any route handler runs.
  app.use(express.json({ limit: String(deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES) }));
  registerRoutes(app, deps);

  // Final safety net: any unhandled throw (e.g. malformed JSON from the parser)
  // becomes a message-only 500 rather than leaking a stack to the client.
  // Arity must be four so Express routes this as an error handler.
  const onError = (
    err: Error & { status?: number },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ): void => {
    res.status(err.status ?? 500).json({ error: err.message || "Internal server error" });
  };
  app.use(onError);

  return app;
}
