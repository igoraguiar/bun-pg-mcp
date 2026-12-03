import { z } from "zod";
import type { ConfigManager } from "./config.js";
import type { SqlPool } from "./sql-pool.js";
import { getHandler } from "./handlers.js";

/**
 * Dependencies required to execute a registered tool. Injected by each transport
 * so there is exactly one behavioral surface for validation, timing and envelope
 * construction regardless of where the call originates.
 */
export interface InvocationDeps {
  configManager: ConfigManager;
  pool: SqlPool;
}

/**
 * Canonical JSON envelope shared by every non-MCP transport. Exactly one of
 * `result` or `error` is present on a given response.
 */
export interface ToolEnvelope {
  tool: string;
  durationMs: number;
  timestamp: string;
  result?: unknown;
  error?: string;
}

/**
 * Validate arguments against the handler's Zod schema and execute the handler,
 * wrapping the outcome in the canonical envelope (tool / durationMs / timestamp
 * / result-or-error). Unknown tools and validation failures short-circuit with
 * zero duration; runtime failures carry only the error message — never a stack.
 */
export async function invokeTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: InvocationDeps,
): Promise<ToolEnvelope> {
  const handler = getHandler(toolName);
  if (!handler) {
    return {
      tool: toolName,
      durationMs: 0,
      timestamp: new Date().toISOString(),
      error: `Tool ${toolName} not found`,
    };
  }

  // Zod pre-validation
  try {
    z.object(handler.schema).parse(args);
  } catch (e: any) {
    return {
      tool: toolName,
      durationMs: 0,
      timestamp: new Date().toISOString(),
      error: `Invalid arguments: ${e.message}`,
    };
  }

  const start = performance.now();
  try {
    const result = await handler.handler(deps.configManager, deps.pool, args);
    return {
      tool: toolName,
      durationMs: Math.round(performance.now() - start),
      timestamp: new Date().toISOString(),
      result,
    };
  } catch (err: any) {
    return {
      tool: toolName,
      durationMs: Math.round(performance.now() - start),
      timestamp: new Date().toISOString(),
      error: err?.message ?? "Unknown error",
    };
  }
}
