import { z, type ZodRawShape } from "zod";
import type { SQL } from "bun";
import { PoolSchema, type ConfigManager, type DbEntry } from "./config";
import type { SqlPool } from "./sql-pool";
import {
  resolvePool,
  validatePoolConfiguration,
  type PoolCliArgs,
} from "./pool-config";
import {
  pgGetServerVersion,
  pgListSchemas,
  pgListTables,
  pgListTableColumns,
  pgListTableForeignKeys,
  pgListTableReferencedBy,
  executeReadOnlyQuery,
  pgGetTableOwner,
  pgGetPrimaryKey,
  pgGetUniqueConstraints,
  pgGetCheckConstraints,
  pgGetExcludeConstraints,
  pgGetTriggers,
  pgListTableForeignKeysEnhanced,
  pgListTriggerFunctions,
  pgDescribeFunction,
} from "./db/helpers";
import type { PgTableDetails, PgTableFullDetails } from "./db/types";

function redactCredentials(url: string): string {
  try {
    const urlObj = new URL(url);
    if (urlObj.password) {
      urlObj.password = "***";
      return urlObj.toString();
    }
    return url;
  } catch {
    return url;
  }
}

async function getDatabasesInfo(configManager: ConfigManager) {
  const config = await configManager.loadConfig();
  if (!config) {
    throw new Error("Failed to load config");
  }
  const dbList = config.databases;
  const dbNames = Object.keys(dbList);
  const defaultDbName =
    dbNames.find((name) => name === config.defaultDatabase) || dbNames.at(0);
  const singleDb = dbNames.length === 1;
  return { dbList, dbNames, defaultDbName, singleDb };
}

async function resolveDatabaseName(
  configManager: ConfigManager,
  database: string | undefined
) {
  const { dbNames, defaultDbName, singleDb } = await getDatabasesInfo(configManager);
  const name = database?.trim() || defaultDbName?.trim() || (singleDb ? dbNames[0] : undefined);
  if (!name) {
    if (dbNames.length === 0) {
      throw new Error("No databases are configured. Please add a database configuration first.");
    } else {
      throw new Error(
        `Multiple databases are configured (${dbNames.length}): ${dbNames.join(", ")}. Please specify the database using the \`database\` parameter.`
      );
    }
  }
  return name;
}

type HandlerFn = (
  configManager: ConfigManager,
  pool: SqlPool,
  args: any,
  poolCli?: PoolCliArgs
) => Promise<any>;

/**
 * Resolve a configured database to its live client: load the entry, resolve its
 * pool options through the pure resolver, and hand both to the pool.
 *
 * Every tool handler and prompt reaches the database through here, so there is
 * exactly one path from a config entry to a SQL client and the configured pool
 * options cannot be forgotten at a call site.
 */
export async function clientForDatabase(
  configManager: ConfigManager,
  pool: SqlPool,
  name: string,
  poolCli?: PoolCliArgs
): Promise<SQL> {
  const entry = await configManager.getConfig(name);
  return pool.get(
    entry.url,
    resolvePool(entry, { env: process.env, cli: poolCli }).options,
  );
}

export type ToolHandler = {
  name: string;
  description: string;
  schema: ZodRawShape;
  handler: HandlerFn;
};

export const handlers: ToolHandler[] = [];

/**
 * Public discovery view of a tool list: name, description and the
 * argument names derived from each Zod schema. This is the single source of
 * truth for tool metadata shared by CLI help and the REST /api/tools endpoint,
 * so transports never drift. Defaults to the full static registry; callers in
 * single-database mode pass the mode-aware catalog's tools instead.
 */
export function listToolCatalog(tools: ToolHandler[] = handlers): { name: string; description: string; args: string[] }[] {
  return tools.map((h) => ({
    name: h.name,
    description: h.description,
    args: Object.keys(h.schema),
  }));
}

handlers.push({
  name: "pg_get_server_version",
  description: "Retrieves PostgreSQL version",
  schema: { database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return pgGetServerVersion(client);
  },
});

handlers.push({
  name: "get_url",
  description: "Retrieves PostgreSQL connection URL",
  schema: { database: z.string().optional() },
  handler: async (configManager, _pool, args) => {
    const name = await resolveDatabaseName(configManager, args.database);
    const { url } = await configManager.getConfig(name);
    return redactCredentials(url);
  },
});

handlers.push({
  name: "pg_list_schemas",
  description: "List PostgreSQL schemas",
  schema: { database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return pgListSchemas(client);
  },
});

handlers.push({
  name: "pg_list_tables",
  description: "List PostgreSQL tables",
  schema: { schema: z.string().default("public"), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const schema = args.schema ?? "public";
    if (!schema) throw new Error("Schema is required");
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return pgListTables(client, schema);
  },
});

handlers.push({
  name: "pg_describe_table",
  description: "Get PostgreSQL table details",
  schema: { schema: z.string().default("public"), table: z.string(), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const schema = args.schema ?? "public";
    const table = args.table;
    if (!schema || !table) throw new Error("Schema and table are required");
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    const columns = await pgListTableColumns(client, table, schema);
    const foreignKeys = await pgListTableForeignKeys(client, table, schema);
    const referencedBy = await pgListTableReferencedBy(client, table, schema);
    const result: PgTableDetails = {
      schema_name: schema,
      table_name: table,
      columns: columns.map((col) => ({
        column_name: col.column_name,
        data_type: col.data_type,
        is_nullable: col.is_nullable,
        column_default: col.column_default,
      })),
      foreign_keys: foreignKeys.map((fk) => ({
        constraint_name: fk.constraint_name,
        referenced_table_schema: fk.referenced_table_schema,
        referenced_table_name: fk.referenced_table_name,
        referenced_column_name: fk.referenced_column_name,
        column_name: fk.column_name,
      })),
      referenced_by: referencedBy.map((rb) => ({
        constraint_name: rb.constraint_name,
        referencing_table_schema: rb.referencing_table_schema,
        referencing_table_name: rb.referencing_table_name,
        referencing_column_name: rb.referencing_column_name,
        referenced_column_name: rb.referenced_column_name,
      })),
    };
    return result;
  },
});

handlers.push({
  name: "pg_describe_table_full",
  description: "Get comprehensive PostgreSQL table details including constraints, owner, triggers and enhanced FK attributes",
  schema: { schema: z.string().default("public"), table: z.string(), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const schema = args.schema ?? "public";
    const table = args.table;
    if (!schema || !table) throw new Error("Schema and table are required");
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);

    const [columns, foreignKeysEnhanced, referencedBy, owner, primaryKey, uniqueConstraints, checkConstraints, excludeConstraints, triggers] = await Promise.all([
      pgListTableColumns(client, table, schema),
      pgListTableForeignKeysEnhanced(client, table, schema),
      pgListTableReferencedBy(client, table, schema),
      pgGetTableOwner(client, table, schema),
      pgGetPrimaryKey(client, table, schema),
      pgGetUniqueConstraints(client, table, schema),
      pgGetCheckConstraints(client, table, schema),
      pgGetExcludeConstraints(client, table, schema),
      pgGetTriggers(client, table, schema),
    ]);

    const result: PgTableFullDetails = {
      schema_name: schema,
      table_name: table,
      owner,
      columns: columns.map(col => ({
        column_name: col.column_name,
        data_type: col.data_type,
        is_nullable: col.is_nullable,
        column_default: col.column_default,
      })),
      primary_key: primaryKey,
      unique_constraints: uniqueConstraints,
      check_constraints: checkConstraints,
      exclude_constraints: excludeConstraints,
      foreign_keys: foreignKeysEnhanced.map(fk => ({
        constraint_name: fk.constraint_name,
        column_name: fk.column_name,
        referenced_table_schema: fk.referenced_table_schema,
        referenced_table_name: fk.referenced_table_name,
        referenced_column_name: fk.referenced_column_name,
        match_option: fk.match_option,
        update_rule: fk.update_rule,
        delete_rule: fk.delete_rule,
        deferrable: fk.deferrable,
      })),
      referenced_by: referencedBy.map(rb => ({
        constraint_name: rb.constraint_name,
        referencing_table_schema: rb.referencing_table_schema,
        referencing_table_name: rb.referencing_table_name,
        referencing_column_name: rb.referencing_column_name,
        referenced_column_name: rb.referenced_column_name,
      })),
      triggers: triggers.map(t => ({
        trigger_name: t.trigger_name,
        action_timing: t.action_timing,
        event_manipulation: t.event_manipulation,
        action_statement: t.action_statement,
        action_orientation: t.action_orientation,
      })),
    };
    return result;
  },
});

handlers.push({
  name: "pg_list_trigger_functions",
  description: "List trigger functions in a schema",
  schema: { schema: z.string().optional(), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const schema = args.schema ?? undefined;
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return pgListTriggerFunctions(client, schema);
  },
});

handlers.push({
  name: "pg_describe_function",
  description: "Get details and definition of a function, works for trigger functions too",
  schema: { schema: z.string().default("public"), function: z.string(), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    const schema = args.schema ?? "public";
    const func = args.function;
    if (!func) throw new Error("Function name is required");
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return pgDescribeFunction(client, func, schema);
  },
});

handlers.push({
  name: "pg_execute_query",
  description: "Execute a read-only SQL query",
  schema: { query: z.string(), database: z.string().optional() },
  handler: async (configManager, pool, args, poolCli) => {
    if (!args.query) throw new Error("Query is required");
    const name = await resolveDatabaseName(configManager, args.database);
    const client = await clientForDatabase(configManager, pool, name, poolCli);
    return executeReadOnlyQuery(client, args.query);
  },
});

handlers.push({
  name: "pg_db_list",
  description: "List configured databases with effective pool settings",
  schema: {},
  handler: async (configManager, _pool, _args, poolCli) => {
    const config = await configManager.loadConfig();
    if (!config) throw new Error("Config file not found");
    return Object.entries(config.databases).map(([name, db]) => {
      const resolved = resolvePool(db, { env: process.env, cli: poolCli });
      return {
        name,
        url: redactCredentials(db.url),
        ttl: db.ttl,
        pool: resolved.options,
        poolSources: resolved.sources,
      };
    });
  },
});

handlers.push({
  name: "pg_db_add",
  description: "Add a new database configuration",
  schema: {
    name: z.string(),
    url: z.string().url(),
    ttl: z.number({ coerce: true }).optional(),
    pool: PoolSchema.optional(),
  },
  handler: async (configManager, pool, args, poolCli) => {
    const ttl = args.ttl ?? 60000;
    const entry: DbEntry = {
      url: args.url,
      ttl,
      ...(args.pool !== undefined && { pool: args.pool }),
    };
    const currentConfig = await configManager.loadConfig();
    if (!currentConfig) throw new Error("Config file not found");
    validatePoolConfiguration(
      {
        ...currentConfig,
        databases: { ...currentConfig.databases, [args.name]: entry },
      },
      { env: process.env, cli: poolCli },
    );
    await configManager.addDatabase(args.name, entry);
    const newConfig = await configManager.loadConfig();
    if (!newConfig) throw new Error("Config file not found");
    pool.reconcile(newConfig, { env: process.env, cli: poolCli });
    return {
      name: args.name,
      url: redactCredentials(args.url),
      ttl,
      ...(args.pool !== undefined && { pool: args.pool }),
    };
  },
});

handlers.push({
  name: "pg_db_update",
  description: "Update an existing database configuration",
  schema: {
    name: z.string(),
    url: z.string().url().optional(),
    ttl: z.number().optional(),
    pool: PoolSchema.optional(),
  },
  handler: async (configManager, pool, args, poolCli) => {
    const existing = await configManager.getConfig(args.name);
    const currentConfig = await configManager.loadConfig();
    if (!currentConfig) throw new Error("Config file not found");
    const update: Partial<DbEntry> = {};
    if (args.url !== undefined) update.url = args.url;
    if (args.ttl !== undefined) update.ttl = args.ttl;
    if (args.pool !== undefined) update.pool = args.pool;
    const mergedEntry: DbEntry = {
      ...existing,
      ...(args.url !== undefined && { url: args.url }),
      ...(args.ttl !== undefined && { ttl: args.ttl }),
      ...(args.pool !== undefined && {
        pool: { ...(existing.pool ?? {}), ...args.pool },
      }),
    };
    validatePoolConfiguration(
      {
        ...currentConfig,
        databases: { ...currentConfig.databases, [args.name]: mergedEntry },
      },
      { env: process.env, cli: poolCli },
    );
    const wasConnected = pool.hasClient(existing.url);
    await configManager.updateDatabase(args.name, update);
    pool.evict(args.name);
    const updatedConfig = await configManager.loadConfig();
    if (!updatedConfig) throw new Error("Config file not found");
    pool.reconcile(updatedConfig, { env: process.env, cli: poolCli });
    const poolChanged = args.pool !== undefined;
    return {
      name: args.name,
      ...(args.url && { url: redactCredentials(args.url) }),
      ...(args.ttl !== undefined && { ttl: args.ttl }),
      ...(poolChanged && { pool: mergedEntry.pool }),
      ...(poolChanged && wasConnected && {
        notice:
          "Pool settings were updated in config but are not effective until this database's client is rebuilt (restart the server).",
      }),
    };
  },
});

handlers.push({
  name: "pg_db_remove",
  description: "Remove a database configuration",
  schema: { name: z.string() },
  handler: async (configManager, pool, args, poolCli) => {
    await configManager.removeDatabase(args.name);
    pool.evict(args.name);
    const remConfig = await configManager.loadConfig();
    if (!remConfig) throw new Error("Config file not found");
    pool.reconcile(remConfig, { env: process.env, cli: poolCli });
    return { name: args.name };
  },
});

handlers.push({
  name: "pg_db_reload",
  description: "Reload database configuration and reconcile SqlPool",
  schema: {},
  handler: async (configManager, pool, _args, poolCli) => {
    const config = await configManager.loadConfig();
    if (!config) throw new Error("Config file not found");
    pool.reconcile(config, { env: process.env, cli: poolCli });
    return Object.keys(config.databases);
  },
});

export function getHandler(name: string): ToolHandler | undefined {
  return handlers.find((h) => h.name === name);
}
