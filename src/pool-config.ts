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
 * existing style; only the connection-URL form is snake_case.
 */
export interface PoolOptions {
  /** Maximum number of concurrent connections to the database. */
  max?: number;
}

/** The slice of a configured database entry that can declare pool options. */
export interface PoolConfigSource {
  pool?: PoolOptions;
}

/**
 * Where an effective pool value came from. Only the config file and Bun's own
 * default exist so far; the URL, environment and CLI levels are added by later
 * tickets and slot into the same vocabulary.
 */
export type PoolSource = "config" | "default";

/** Outcome of {@linkcode resolvePool}: effective options plus their provenance. */
export interface ResolvedPool {
  /** Effective options, ready to spread into the SQL client's options object. */
  options: PoolOptions;
  /** Source of each effective option, for display and diagnostics. */
  sources: Record<keyof PoolOptions, PoolSource>;
}

/**
 * Bun's documented default maximum pool size. Stated here as the value the
 * resolver falls back to; Bun uses the same number.
 */
const DEFAULT_MAX = 10;

/**
 * Resolve a database's effective pool options.
 *
 * Precedence, highest first, resolved **per field** so one option can be set
 * without restating its siblings: config `pool` field, then Bun's default. The
 * connection-URL, environment and CLI levels sit between those two and are added
 * by later tickets.
 *
 * Values are validated by the config schema before they reach here, so an
 * invalid `pool` block fails at startup rather than being repaired silently.
 *
 * @param entry The database entry declaring pool options; absent means nothing
 *   was declared and every option falls back to Bun's default.
 */
export function resolvePool(entry: PoolConfigSource | null | undefined): ResolvedPool {
  return {
    options: {
      max: entry?.pool?.max ?? DEFAULT_MAX,
    },
    sources: {
      max: entry?.pool?.max !== undefined ? "config" : "default",
    },
  };
}