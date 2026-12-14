/**
 * Connection-pool option resolution (ADR-0002).
 *
 * This module is the feature's single seam between pg-mcp's configuration and
 * Bun's SQL client: it turns a database entry's declared `pool` block into the
 * effective options handed to the client, and reports where each effective value
 * came from so the tool surface can display them without re-deriving precedence.
 *
 * It is **pure** — every input is passed in and it performs no filesystem,
 * network or database access — mirroring `resolveMode` in `./mode.ts`.
 */

/**
 * Pool options pg-mcp resolves and hands to Bun's SQL client.
 *
 * Field names are camelCase, matching Bun's options object and the config file's
 * existing style; only the connection-URL form is snake_case. Durations are in
 * **seconds**, Bun's own unit — unlike `ttl`, which is milliseconds and is not
 * part of this block.
 */
export interface PoolOptions {
  /** Maximum number of concurrent connections to the database. */
  max?: number;
  /**
   * Close a connection that has been idle for this many seconds; `0` keeps
   * connections open. Does not limit how long a caller waits when the pool is
   * busy (docs/research/bun-sql-connection-url-pool-params.md §7).
   */
  idleTimeout?: number;
  /** Maximum time in seconds to wait when establishing a connection. */
  connectionTimeout?: number;
  /** Maximum lifetime in seconds of a connection; `0` means no maximum. */
  maxLifetime?: number;
  /** Whether Bun automatically creates prepared statements. */
  prepare?: boolean;
}

/** The slice of a configured database entry that can declare pool options. */
export interface PoolConfigSource {
  pool?: PoolOptions;
}

/** Explicit resolution inputs supplied by a caller, never read from globals. */
export interface PoolInputs {
  /** Environment map (usually `process.env`), supplying deployment defaults. */
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Where an effective pool value came from. The URL and CLI levels are added by
 * later tickets and slot into the same vocabulary.
 */
export type PoolSource = "config" | "env" | "default";

/** Environment variable supplying each option as a deployment-wide default. */
export const POOL_ENV_VARS: Readonly<Record<keyof PoolOptions, string>> = {
  max: "PG_MCP_POOL_MAX",
  idleTimeout: "PG_MCP_POOL_IDLE_TIMEOUT",
  connectionTimeout: "PG_MCP_POOL_CONNECTION_TIMEOUT",
  maxLifetime: "PG_MCP_POOL_MAX_LIFETIME",
  prepare: "PG_MCP_POOL_PREPARE",
};

/** Outcome of {@linkcode resolvePool}: effective options plus their provenance. */
export interface ResolvedPool {
  /** Effective options, ready to spread into the SQL client's options object. */
  options: PoolOptions;
  /** Source of each effective option, for display and diagnostics. */
  sources: Record<keyof PoolOptions, PoolSource>;
}

/**
 * Bun's documented defaults. Stated here as the values the resolver falls back
 * to; Bun uses the same numbers.
 */
const DEFAULT_MAX = 10;
const DEFAULT_IDLE_TIMEOUT = 0;
const DEFAULT_CONNECTION_TIMEOUT = 30;
const DEFAULT_MAX_LIFETIME = 0;
const DEFAULT_PREPARE = true;

const DEFAULT_OPTIONS: Readonly<PoolOptions> = {
  max: DEFAULT_MAX,
  idleTimeout: DEFAULT_IDLE_TIMEOUT,
  connectionTimeout: DEFAULT_CONNECTION_TIMEOUT,
  maxLifetime: DEFAULT_MAX_LIFETIME,
  prepare: DEFAULT_PREPARE,
};

/** Parse the environment layer, validating every variable that is present. */
function parseEnvPool(
  env: Readonly<Record<string, string | undefined>>,
): Partial<PoolOptions> {
  const parsed: Partial<PoolOptions> = {};

  const max = env[POOL_ENV_VARS.max];
  if (max !== undefined) {
    const value = parseEnvNumber(POOL_ENV_VARS.max, max);
    if (!Number.isInteger(value) || value < 1) {
      throw malformedEnv(
        POOL_ENV_VARS.max,
        "an integer of at least 1",
        max,
      );
    }
    parsed.max = value;
  }

  for (const key of ["idleTimeout", "connectionTimeout", "maxLifetime"] as const) {
    const raw = env[POOL_ENV_VARS[key]];
    if (raw === undefined) continue;
    const value = parseEnvNumber(POOL_ENV_VARS[key], raw);
    if (value < 0) {
      throw malformedEnv(
        POOL_ENV_VARS[key],
        "a finite number of at least 0 (seconds)",
        raw,
      );
    }
    parsed[key] = value;
  }

  const prepareRaw = env[POOL_ENV_VARS.prepare];
  if (prepareRaw !== undefined) {
    const normalized = prepareRaw.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      parsed.prepare = true;
    } else if (normalized === "false" || normalized === "0") {
      parsed.prepare = false;
    } else {
      throw malformedEnv(
        POOL_ENV_VARS.prepare,
        "a boolean (true, false, 1 or 0)",
        prepareRaw,
      );
    }
  }

  return parsed;
}

function malformedEnv(name: string, expectation: string, raw: string): Error {
  return new Error(
    `Invalid environment variable ${name}: expected ${expectation}, got ${JSON.stringify(raw)}`,
  );
}

function parseEnvNumber(name: string, raw: string): number {
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(value)) {
    throw malformedEnv(name, "a finite number", raw);
  }
  return value;
}

/**
 * Validate a loaded configuration's pool values across every source that is
 * present, so a bad environment variable fails startup before any query runs.
 * Used by every startup path after loading config.
 */
export function validatePoolConfiguration(
  config: { databases: Record<string, PoolConfigSource> } | null,
  inputs: PoolInputs = {},
): void {
  // Validate the environment layer even when no database is configured.
  parseEnvPool(inputs.env ?? {});
  if (!config) return;
  for (const entry of Object.values(config.databases)) {
    resolvePool(entry, inputs);
  }
}

/**
 * Resolve a database's effective pool options.
 *
 * Precedence, highest first, resolved **per field** so one option can be set
 * without restating its siblings: config `pool` field, then an environment
 * default, then Bun's default. The connection-URL and CLI levels sit above the
 * environment and are added by later tickets.
 *
 * Config values are validated by the config schema before they reach here.
 * Environment values arrive as strings and are parsed and validated here; a
 * malformed value throws naming the variable.
 *
 * @param entry The database entry declaring pool options; absent means nothing
 *   was declared and every option falls back to Bun's default.
 * @param inputs Explicit environment map supplied by the caller.
 */
export function resolvePool(
  entry: PoolConfigSource | null | undefined,
  inputs: PoolInputs = {},
): ResolvedPool {
  const pool = entry?.pool;
  const env = parseEnvPool(inputs.env ?? {});
  const pick = <K extends keyof PoolOptions>(key: K) => {
    if (pool?.[key] !== undefined) {
      return { value: pool[key], source: "config" as const };
    }
    if (env[key] !== undefined) {
      return { value: env[key], source: "env" as const };
    }
    return { value: DEFAULT_OPTIONS[key], source: "default" as const };
  };

  const max = pick("max");
  const idleTimeout = pick("idleTimeout");
  const connectionTimeout = pick("connectionTimeout");
  const maxLifetime = pick("maxLifetime");
  const prepare = pick("prepare");
  return {
    options: {
      max: max.value,
      idleTimeout: idleTimeout.value,
      connectionTimeout: connectionTimeout.value,
      maxLifetime: maxLifetime.value,
      prepare: prepare.value,
    },
    sources: {
      max: max.source,
      idleTimeout: idleTimeout.source,
      connectionTimeout: connectionTimeout.source,
      maxLifetime: maxLifetime.source,
      prepare: prepare.source,
    },
  };
}
