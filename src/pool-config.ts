/**
 * Connection-pool option resolution (ADR-0002).
 *
 * This module is the feature's single seam between pg-mcp's configuration and
 * Bun's SQL client: it turns a database entry's declared `pool` block, its
 * connection URL's pool parameters, and the environment into the effective
 * options handed to the client, and reports where each effective value came
 * from so the tool surface can display them without re-deriving precedence.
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
  /** Connection URL; its query string may carry snake_case pool parameters. */
  url?: string;
  pool?: PoolOptions;
}

/** Raw string values of the `--pool-*` CLI flags, as parsed from argv. */
export interface PoolCliArgs {
  max?: string;
  idleTimeout?: string;
  connectionTimeout?: string;
  maxLifetime?: string;
  prepare?: string;
}

/** Explicit resolution inputs supplied by a caller, never read from globals. */
export interface PoolInputs {
  /** Environment map (usually `process.env`), supplying deployment defaults. */
  env?: Readonly<Record<string, string | undefined>>;
  /** CLI pool flag values, the highest-precedence source. */
  cli?: PoolCliArgs;
}

/** Where an effective pool value came from. */
export type PoolSource = "config" | "cli" | "url" | "env" | "default";

type PoolValueMap = {
  max: number;
  idleTimeout: number;
  connectionTimeout: number;
  maxLifetime: number;
  prepare: boolean;
};

/** Environment variable supplying each option as a deployment-wide default. */
export const POOL_ENV_VARS: Readonly<Record<keyof PoolOptions, string>> = {
  max: "PG_MCP_POOL_MAX",
  idleTimeout: "PG_MCP_POOL_IDLE_TIMEOUT",
  connectionTimeout: "PG_MCP_POOL_CONNECTION_TIMEOUT",
  maxLifetime: "PG_MCP_POOL_MAX_LIFETIME",
  prepare: "PG_MCP_POOL_PREPARE",
};

/** CLI flag name (without leading `--`) for each pool option. */
export const POOL_CLI_FLAGS: Readonly<Record<keyof PoolOptions, string>> = {
  max: "pool-max",
  idleTimeout: "pool-idle-timeout",
  connectionTimeout: "pool-connection-timeout",
  maxLifetime: "pool-max-lifetime",
  prepare: "pool-prepare",
};

/** Accepted connection-URL query keys (Bun's snake_case spellings). */
const URL_POOL_KEYS: ReadonlyMap<string, keyof PoolOptions> = new Map([
  ["max", "max"],
  ["idle_timeout", "idleTimeout"],
  ["connection_timeout", "connectionTimeout"],
  ["connect_timeout", "connectionTimeout"],
  ["max_lifetime", "maxLifetime"],
  ["prepare", "prepare"],
]);

interface NearMissTarget {
  option: keyof PoolOptions;
  normalized: string;
  spelling: string;
  allowTypo: boolean;
}

/**
 * Keys recognized as a pool option written in the wrong shape (camelCase or a
 * near-miss spelling). Legitimate server parameters are not close enough to
 * match; `connect_timeout` is accepted above so it never lands here.
 */
const NEAR_MISS_TARGETS: readonly NearMissTarget[] = [
  { option: "max", normalized: "max", spelling: "max", allowTypo: false },
  { option: "max", normalized: "maxconnections", spelling: "max", allowTypo: false },
  { option: "max", normalized: "maxconnection", spelling: "max", allowTypo: false },
  { option: "max", normalized: "maximum", spelling: "max", allowTypo: false },
  { option: "idleTimeout", normalized: "idletimeout", spelling: "idle_timeout", allowTypo: true },
  { option: "connectionTimeout", normalized: "connectiontimeout", spelling: "connection_timeout", allowTypo: true },
  { option: "connectionTimeout", normalized: "connecttimeout", spelling: "connect_timeout", allowTypo: true },
  { option: "maxLifetime", normalized: "maxlifetime", spelling: "max_lifetime", allowTypo: true },
  { option: "prepare", normalized: "prepare", spelling: "prepare", allowTypo: false },
  { option: "prepare", normalized: "prepared", spelling: "prepare", allowTypo: false },
  { option: "prepare", normalized: "preparedstatements", spelling: "prepare", allowTypo: false },
  { option: "prepare", normalized: "preparestatements", spelling: "prepare", allowTypo: false },
];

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

function expectedValue(key: keyof PoolOptions): string {
  if (key === "max") return "an integer of at least 1";
  if (key === "prepare") return "a boolean (true, false, 1 or 0)";
  return "a finite number of at least 0 (seconds)";
}

function renderRaw(raw: unknown): string {
  return typeof raw === "string" ? JSON.stringify(raw) : String(raw);
}

function malformedOption(
  key: keyof PoolOptions,
  source: string,
  raw: unknown,
): Error {
  return new Error(
    `Invalid pool option "${key}" from ${source}: expected ${expectedValue(key)}, got ${renderRaw(raw)}`,
  );
}

/**
 * Parse and validate a string value for one option. Shared by every string
 * source (environment variables, URL query parameters and later CLI flags) so
 * the bounds are identical wherever a value originates.
 */
function parsePoolString<K extends keyof PoolOptions>(
  key: K,
  raw: string,
  source: string,
): PoolValueMap[K] {
  const trimmed = raw.trim();
  if (key === "prepare") {
    const normalized = trimmed.toLowerCase();
    if (normalized === "true" || normalized === "1") return true as PoolValueMap[K];
    if (normalized === "false" || normalized === "0") return false as PoolValueMap[K];
    throw malformedOption(key, source, raw);
  }
  const value = trimmed === "" ? Number.NaN : Number(trimmed);
  if (!Number.isFinite(value)) throw malformedOption(key, source, raw);
  if (key === "max") {
    if (!Number.isInteger(value) || value < 1) throw malformedOption(key, source, raw);
    return value as PoolValueMap[K];
  }
  if (value < 0) throw malformedOption(key, source, raw);
  return value as PoolValueMap[K];
}

/** Validate the config-file layer with the same bounds as every string source. */
function parseConfigPool(pool: PoolOptions | undefined): Partial<PoolOptions> {
  const parsed: Partial<PoolOptions> = {};
  if (!pool) return parsed;
  for (const key of Object.keys(DEFAULT_OPTIONS) as (keyof PoolOptions)[]) {
    const value = pool[key];
    if (value === undefined) continue;
    if (key === "prepare") {
      if (typeof value !== "boolean") {
        throw malformedOption(key, "config file", value);
      }
      parsed.prepare = value;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw malformedOption(key, "config file", value);
    }
    if (key === "max") {
      if (!Number.isInteger(value) || value < 1) {
        throw malformedOption(key, "config file", value);
      }
      parsed.max = value;
      continue;
    }
    if (value < 0) throw malformedOption(key, "config file", value);
    const durationKey = key as "idleTimeout" | "connectionTimeout" | "maxLifetime";
    parsed[durationKey] = value;
  }
  return parsed;
}

function setPoolOption(
  target: Partial<PoolOptions>,
  key: keyof PoolOptions,
  value: number | boolean,
): void {
  if (key === "prepare") {
    target.prepare = value as boolean;
  } else {
    target[key] = value as number;
  }
}

/** Parse the environment layer, validating every variable that is present. */
function parseEnvPool(
  env: Readonly<Record<string, string | undefined>>,
): Partial<PoolOptions> {
  const parsed: Partial<PoolOptions> = {};
  for (const key of Object.keys(POOL_ENV_VARS) as (keyof PoolOptions)[]) {
    const name = POOL_ENV_VARS[key];
    const raw = env[name];
    if (raw === undefined) continue;
    setPoolOption(
      parsed,
      key,
      parsePoolString(key, raw, `environment variable ${name}`),
    );
  }
  return parsed;
}

/** Parse the CLI layer, validating every flag value that is present. */
function parseCliPool(cli: PoolCliArgs): Partial<PoolOptions> {
  const parsed: Partial<PoolOptions> = {};
  for (const key of Object.keys(POOL_CLI_FLAGS) as (keyof PoolOptions)[]) {
    const raw = cli[key];
    if (raw === undefined) continue;
    setPoolOption(
      parsed,
      key,
      parsePoolString(key, raw, `command-line flag --${POOL_CLI_FLAGS[key]}`),
    );
  }
  return parsed;
}

function decodeQueryComponent(component: string): string {
  try {
    return decodeURIComponent(component.replace(/\+/g, " "));
  } catch {
    return component;
  }
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0]!;
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = previous[j]!;
      previous[j] = Math.min(
        previous[j]! + 1,
        previous[j - 1]! + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = saved;
    }
  }
  return previous[b.length]!;
}

function findNearMiss(rawKey: string): NearMissTarget | undefined {
  const normalized = normalizeKey(rawKey);
  if (normalized === "") return undefined;
  for (const target of NEAR_MISS_TARGETS) {
    if (normalized === target.normalized) return target;
    if (
      target.allowTypo &&
      Math.abs(normalized.length - target.normalized.length) <= 2 &&
      levenshtein(normalized, target.normalized) <=
        (target.normalized.length >= 10 ? 2 : 1)
    ) {
      return target;
    }
  }
  return undefined;
}

function nearMissError(rawKey: string, target: NearMissTarget): Error {
  const unit =
    target.option === "max"
      ? "an integer of at least 1"
      : target.option === "prepare"
        ? "a boolean (true, false, 1 or 0)"
        : "seconds";
  return new Error(
    `Invalid pool option "${rawKey}" from connection URL: use "${target.spelling}" (${unit}) instead`,
  );
}

interface ParsedConnectionUrl {
  pool: Partial<PoolOptions>;
  /** The URL with recognized pool query parameters removed, other keys untouched. */
  sanitizedUrl: string;
}

/**
 * Parse a connection URL's query string ourselves (ADR-0002): Bun documents no
 * precedence between URL parameters and options-object fields, so pg-mcp owns
 * the pool keys. Recognized pool keys are parsed and removed from the returned
 * URL; unrecognized keys stay byte-for-byte in place so Bun still forwards them
 * to the server as startup parameters; a recognizable wrong-shape pool key is a
 * hard error.
 */
function parseConnectionUrl(url: string): ParsedConnectionUrl {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) {
    return { pool: {}, sanitizedUrl: url };
  }
  const hashStart = url.indexOf("#", queryStart);
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const base = url.slice(0, queryStart);
  const query = url.slice(queryStart + 1, queryEnd);
  const fragment = hashStart === -1 ? "" : url.slice(hashStart);

  const pool: Partial<PoolOptions> = {};
  const kept: string[] = [];
  const segments = query === "" ? [] : query.split("&");
  for (const segment of segments) {
    const equals = segment.indexOf("=");
    const rawKey = equals === -1 ? segment : segment.slice(0, equals);
    const rawValue = equals === -1 ? "" : segment.slice(equals + 1);
    const key = decodeQueryComponent(rawKey);
    const option = URL_POOL_KEYS.get(key);
    if (option !== undefined) {
      const value = decodeQueryComponent(rawValue);
      setPoolOption(
        pool,
        option,
        parsePoolString(option, value, `connection URL (key "${key}")`),
      );
      continue;
    }
    const nearMiss = findNearMiss(key);
    if (nearMiss) {
      // Name the canonical spelling for the option it matched.
      throw nearMissError(key, nearMiss);
    }
    kept.push(segment);
  }

  const sanitizedUrl =
    base + (kept.length > 0 ? `?${kept.join("&")}` : "") + fragment;
  return { pool, sanitizedUrl };
}

/**
 * Return a connection URL with recognized pool query parameters removed, so
 * passing it to Bun's SQL client cannot let the URL re-arbitrate precedence
 * against the options pg-mcp resolved. Non-pool keys are preserved untouched.
 */
export function stripPoolQueryParams(url: string): string {
  return parseConnectionUrl(url).sanitizedUrl;
}

/**
 * Validate a loaded configuration's pool values across every source that is
 * present, so a bad environment variable, CLI flag or URL parameter fails
 * startup before any query runs. Used by every startup path after loading config.
 */
export function validatePoolConfiguration(
  config: { databases: Record<string, PoolConfigSource> } | null,
  inputs: PoolInputs = {},
): void {
  // Validate the environment and CLI layers even when no database is configured.
  parseEnvPool(inputs.env ?? {});
  parseCliPool(inputs.cli ?? {});
  if (!config) return;

  // Resolve every entry once, then enforce the one-client-per-URL invariant:
  // entries sharing a URL must agree on all resolved pool settings, or one
  // entry's settings would silently win (ADR-0002).
  const seenByUrl = new Map<
    string,
    { name: string; resolved: ResolvedPool }
  >();
  for (const [name, entry] of Object.entries(config.databases)) {
    const resolved = resolvePool(entry, inputs);
    if (entry.url === undefined) continue;
    const previous = seenByUrl.get(entry.url);
    if (!previous) {
      seenByUrl.set(entry.url, { name, resolved });
      continue;
    }
    const conflicts = (
      Object.keys(resolved.options) as (keyof PoolOptions)[]
    ).filter(
      (key) => previous.resolved.options[key] !== resolved.options[key],
    );
    if (conflicts.length > 0) {
      const detail = conflicts
        .map(
          (key) =>
            `option "${key}" resolves to ${renderRaw(previous.resolved.options[key])} for "${previous.name}" and ${renderRaw(resolved.options[key])} for "${name}"`,
        )
        .join("; ");
      throw new Error(
        `Conflicting pool settings for entries sharing a connection URL: ${detail}`,
      );
    }
  }
}

/**
 * Resolve a database's effective pool options.
 *
 * Precedence, highest first, resolved **per field** so one option can be set
 * without restating its siblings: CLI flag, config `pool` field, connection-URL
 * query parameter, environment default, then Bun's default.
 *
 * Config values are validated by the config schema before they reach here.
 * CLI, URL and environment values arrive as strings and are parsed and
 * validated here; a malformed value throws naming the key and its source.
 *
 * @param entry The database entry declaring pool options and/or a URL; absent
 *   means nothing was declared and every option falls back to Bun's default.
 * @param inputs Explicit CLI flags and environment map supplied by the caller.
 */
export function resolvePool(
  entry: PoolConfigSource | null | undefined,
  inputs: PoolInputs = {},
): ResolvedPool {
  const pool = parseConfigPool(entry?.pool);
  const urlPool = entry?.url ? parseConnectionUrl(entry.url).pool : {};
  const env = parseEnvPool(inputs.env ?? {});
  const cli = parseCliPool(inputs.cli ?? {});
  const pick = <K extends keyof PoolOptions>(key: K) => {
    if (cli[key] !== undefined) {
      return { value: cli[key], source: "cli" as const };
    }
    if (pool?.[key] !== undefined) {
      return { value: pool[key], source: "config" as const };
    }
    if (urlPool[key] !== undefined) {
      return { value: urlPool[key], source: "url" as const };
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
