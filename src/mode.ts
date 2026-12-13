import { z, type ZodRawShape } from "zod";
import { handlers, type ToolHandler } from "./handlers";

/**
 * Environment variable that declares single-database mode. Any value other than
 * an explicit falsy one (`false`, `0`, empty) enables the mode, so a shared
 * config can be overridden from a container or service unit.
 */
export const SINGLE_DATABASE_ENV_VAR = "PG_MCP_SINGLE_DATABASE";

/** Values of {@linkcode SINGLE_DATABASE_ENV_VAR} that explicitly disable the mode. */
const FALSY_ENV_VALUES = new Set(["", "0", "false"]);

/**
 * Tools omitted from the surface in single-database mode: the database
 * management tools, which would let a client repoint the lockdown, and
 * `get_url`, which leaks host and database name even after credential
 * redaction. Both omissions are deliberate (ADR-0001).
 */
const OMITTED_IN_SINGLE_DATABASE = new Set([
  "pg_db_list",
  "pg_db_add",
  "pg_db_update",
  "pg_db_remove",
  "pg_db_reload",
  "get_url",
]);

/** CLI-declared mode inputs, as produced by the main argument parser. */
export interface ModeCliArgs {
  /** `--single-database` */
  singleDatabase?: boolean;
  /** `--database-url <url>` — implies the mode and wins over every other source. */
  databaseUrl?: string;
}

/** The slice of the loaded configuration that can declare the mode. */
export interface ModeConfigSource {
  singleDatabase?: boolean;
}

/** Outcome of {@linkcode resolveMode}. */
export interface ResolvedMode {
  singleDatabase: boolean;
  /**
   * Connection string supplied via `--database-url`. Runtime-only: it is never
   * written to the config file, and the config's `databases` map is ignored
   * while it is present.
   */
  fixedDatabaseUrl?: string;
}

/**
 * The mode-aware tool surface: which tools exist, with which arguments, plus
 * the argument shape of the `gen_types` prompt. Derived once per process so the
 * surface cannot change mid-session.
 */
export interface ModeCatalog {
  tools: ToolHandler[];
  /** Argument shape of the `gen_types` prompt in this mode. */
  genTypesArgs: ZodRawShape;
}

/** Argument shape of the `gen_types` prompt before mode-aware derivation. */
const GEN_TYPES_ARGS: ZodRawShape = {
  database: z.string().optional(),
  schema: z.string().optional(),
  tables: z.string().optional(),
};

/**
 * Resolve whether single-database mode is active and which fixed database (if
 * any) was supplied at runtime.
 *
 * Precedence, highest first:
 * 1. `--database-url` — implies the mode and wins over every other declaration,
 *    including an explicit disable, so the URL passed is never silently ignored.
 * 2. the `--single-database` CLI flag.
 * 3. the `PG_MCP_SINGLE_DATABASE` environment variable — an explicit falsy value
 *    (`false`, `0`, empty) disables the mode, overriding a config `true`.
 * 4. the `singleDatabase` config key.
 *
 * Pure: every input is passed in, so the trickiest rules are testable once at
 * the highest seam.
 */
export function resolveMode(
  cli: ModeCliArgs,
  env: Readonly<Record<string, string | undefined>>,
  config: ModeConfigSource | null,
): ResolvedMode {
  const databaseUrl = cli.databaseUrl?.trim();
  if (databaseUrl) {
    return { singleDatabase: true, fixedDatabaseUrl: databaseUrl };
  }
  if (cli.singleDatabase) {
    return { singleDatabase: true };
  }
  const envValue = env[SINGLE_DATABASE_ENV_VAR];
  if (envValue !== undefined) {
    return {
      singleDatabase: !FALSY_ENV_VALUES.has(envValue.trim().toLowerCase()),
    };
  }
  return { singleDatabase: config?.singleDatabase === true };
}

/**
 * Derive the tool surface for a resolved mode.
 *
 * With the mode off this is the full static registry, unchanged. With the mode
 * on it drops the database management tools and `get_url`, and strips the
 * `database` argument from every remaining tool schema and from the `gen_types`
 * prompt — so no transport can expose a parameter the client cannot use.
 *
 * The static registry is never mutated: stripped schemas are new objects.
 */
export function deriveToolCatalog(mode: ResolvedMode): ModeCatalog {
  if (!mode.singleDatabase) {
    return { tools: handlers, genTypesArgs: GEN_TYPES_ARGS };
  }
  return {
    tools: handlers
      .filter((h) => !OMITTED_IN_SINGLE_DATABASE.has(h.name))
      .map((h) => ({ ...h, schema: withoutDatabase(h.schema) })),
    genTypesArgs: withoutDatabase(GEN_TYPES_ARGS),
  };
}

/** Copy a Zod argument shape without the `database` argument. */
function withoutDatabase(schema: ZodRawShape): ZodRawShape {
  const { database: _database, ...rest } = schema;
  return rest;
}
