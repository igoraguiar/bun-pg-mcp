import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ConfigManager } from "./config";
import { SqlPool } from "./sql-pool";
import { clientForDatabase } from "./handlers";
import { deriveToolCatalog, type ResolvedMode } from "./mode";
import { pgListTables } from "./db/helpers";
import type { PoolCliArgs } from "./pool-config";

async function textResult(data: any): Promise<CallToolResult> {
  data = await Promise.resolve(data);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ result: data }, null, 2),
      },
    ],
  };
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
  return {
    dbList,
    dbNames,
    defaultDbName,
    singleDb,
  };
}

async function resolveDatabaseName(
  configManager: ConfigManager,
  database: string | undefined
) {
  const { dbNames, defaultDbName, singleDb } = await getDatabasesInfo(
    configManager
  );
  const name =
    database?.trim() ||
    defaultDbName?.trim() ||
    (singleDb ? dbNames[0] : undefined);
  if (!name) {
    if (dbNames.length === 0) {
      throw new Error(
        "No databases are configured. Please add a database configuration first."
      );
    } else {
      throw new Error(
        `Multiple databases are configured (${dbNames.length}): ${dbNames.join(
          ", "
        )}. Please specify the database using the \`database\` parameter.`
      );
    }
  }
  return name;
}

interface McpServerOptions {
  pool?: SqlPool;
  configManager?: ConfigManager;
  version?: string;
  /** Resolved mode; defaults to multi-database (mode off). */
  mode?: ResolvedMode;
  /** Raw `--pool-*` flag values, threaded to resolver calls and reconciliation. */
  poolCli?: PoolCliArgs;
}

/**
 * Build the MCP server for a resolved mode. The tool surface and the gen_types
 * prompt arguments come from the mode-aware catalog, so a single-database
 * server omits the database-management tools and the `database` parameter.
 * The config watcher is not started in single-database mode (ADR-0001): a
 * restart is the only way to change the fixed database.
 */
export function createMcpServer({
  pool = new SqlPool(),
  configManager = new ConfigManager(),
  version = "unknown",
  mode = { singleDatabase: false },
  poolCli,
}: McpServerOptions = {}) {
  if (!mode.singleDatabase) {
    configManager.startWatching((newConfig) => {
      try {
        pool.reconcile(newConfig, { env: process.env, cli: poolCli });
      } catch (error) {
        console.error("Auto-reload error: Failed to reconcile SqlPool", error);
      }
    });
  }

  const server = new McpServer({
    name: "PG MCP Server",
    version,
  });

  const catalog = deriveToolCatalog(mode);

  for (const h of catalog.tools) {
    server.tool(
      h.name,
      h.description,
      h.schema,
      async (args) => {
        try {
          const result = await h.handler(configManager, pool, args, poolCli);
          return textResult(result);
        } catch (error) {
          return textResult({
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      }
    );
  }

  server.prompt(
    "gen_types",
    "Generate TypeScript types for the comma separated tables",
    catalog.genTypesArgs,
    // In single-database mode the catalog's genTypesArgs has no `database`
    // key, so the SDK strips it and it arrives undefined; the fixed database
    // is resolved from the config's defaultDatabase below.
    async (args: { schema?: string; tables?: string; database?: string }) => {
      try {
        let { schema, tables, database } = args;
        schema = schema?.trim() || "public";
        tables = tables?.trim() || undefined;
        database = database?.trim() || undefined;
        const name = await resolveDatabaseName(configManager, database);
        const tableList =
          tables?.split(",").map((table) => table.trim()) ??
          (
            await pgListTables(
              await clientForDatabase(configManager, pool, name, poolCli),
              schema
            )
          ).map((table) => table.table_name);
        return {
          description: `Generate TypeScript types for tables: ${tableList.join(
            ", "
          )}`,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Use pg_describe_table tool to get table details and generate TypeScript types for each table using the following parameters:
- schema "${schema}"
- tables ${tableList.join(", ")}
- database "${name}"
                
Include all columns and their types.`,
              },
            },
          ],
        };
      } catch (error) {
        return {
          description: "Error generating types",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Error: ${
                  error instanceof Error ? error.message : "Unknown error"
                }`,
              },
            },
          ],
        };
      }
    }
  );

  return server;
}
