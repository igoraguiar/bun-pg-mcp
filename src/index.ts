#!/usr/bin/env bun

import express from "express";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "crypto";
import { createMcpServer } from "./server";
import { version } from "../package.json";
import { resolve } from "path";
import { parseMainArgs } from "./args";
import { buildCore, buildConfigManager, confirmFixedDatabase, installGracefulShutdown } from "./bootstrap";
import { resolveMode } from "./mode";
import { createRestApp, resolveBindHost } from "./rest";
import { parseCliArgs, printHelp, printToolHelp, runTool } from "./cli";
import { validatePoolConfiguration, type PoolCliArgs } from "./pool-config";

function getBunPgMcpFile() {
  return import.meta.file === "index.ts"
    ? `bun run ${import.meta.path}`
    : import.meta.file;
}

function printSkill() {
  const bunPgMcpFile = getBunPgMcpFile();
  console.log(`---
name: pg-mcp-cli
description: Use bun-pg-mcp CLI mode to query and manage PostgreSQL databases via command line with JSON output.
---

# pg-mcp CLI Usage

## Purpose
This skill teaches an agent how to use bun-pg-mcp in \`--mode cli\` to execute PostgreSQL tools via command line and receive JSON results.

## Configuration
The server reads configuration from \`PG_MCP_CONFIG_PATH\` environment variable. Default: \`$HOME/.config/pg-mcp/config.json\`.

Config schema:
{
  "databases": {
    "name": {
      "url": "postgresql://user:password@host:port/db",
      "ttl": 60000,
      "pool": {
        "max": 10,
        "idleTimeout": 0,
        "connectionTimeout": 30,
        "maxLifetime": 0,
        "prepare": true
      }
    }
  },
  "autoReload": true,
  "defaultDatabase": "name",
  "singleDatabase": false
}

Pool options resolve independently in this order: CLI flag (--pool-max,
--pool-idle-timeout, --pool-connection-timeout, --pool-max-lifetime,
--pool-prepare) > config pool block > URL query parameters (snake_case:
max, idle_timeout, connection_timeout/connect_timeout, max_lifetime,
prepare; seconds) > PG_MCP_POOL_* environment variables > Bun defaults.
All pool durations are seconds (ttl is milliseconds and is not applied to
the pool). Invalid or conflicting same-URL settings fail startup naming the
source; pool changes require a restart for already-connected databases.

Query timeouts are not a pg-mcp option: add PostgreSQL's statement_timeout
(in milliseconds, e.g. ?statement_timeout=120000 or
?options=-c%20statement_timeout%3D120000) to a database URL and the server
cancels statements that exceed it (SQLSTATE 57014). Applies per database
entry and takes effect on restart.

If no config exists but \`POSTGRES_URL\` is set, a default database named \`default\` is created and named as defaultDatabase.

## Single-Database Mode
By default pg-mcp serves every configured database and exposes the pg_db_* management tools and get_url. In single-database mode it serves exactly one fixed database: the pg_db_* tools and get_url are omitted, no tool carries a database parameter, and the gen_types prompt drops its database argument. This is for locked-down deployments where the client should never add, remove, or repoint databases.

Declare the mode three ways; precedence is CLI > env > config:
  --single-database             CLI flag (highest precedence)
  PG_MCP_SINGLE_DATABASE=1      environment variable; an explicit falsy value
                                (false, 0, empty) disables the mode, overriding
                                a config true
  "singleDatabase": true        config key (lowest precedence)

The fixed database is the config's defaultDatabase entry, which must be set and must name a configured database.

Runtime fixed database:
  --database-url <url>          implies single-database mode and wins over every
                                other declaration (including an explicit disable).
                                The fixed database is that URL; runtime-only,
                                never persisted, and the config's databases map is
                                ignored (default pool TTL 60000).

CAVEAT: --database-url puts credentials in argv, visible via ps. The PG_MCP_SINGLE_DATABASE environment variable remains the safer channel for secrets.

The mode applies uniformly to all transports (stdio, http, rest, cli). In cli mode, passing --database is a hard error. The config auto-reload watcher is disabled in this mode; a restart is the only way to change the fixed database.

## CLI Invocation
Generic form:
${bunPgMcpFile} --mode cli --tool <tool_name> [--database <name>] [--key value...]

With bun wrapper:
bun run src/index.ts --mode cli --tool <tool_name> ...

Flags:
--tool, -t <name>   Required tool name
--database, -d <name>   Target database, required when multiple databases configured
--help, -h          Print help for all tools
--help <tool_name>  Print help for a specific tool
--format, -f        Output format, only json supported
--verbose, -v       Print debug info to stderr
--skill             Print this skill documentation to stdout

Pool flags (highest precedence for pool options, applied in every mode; visible in process arguments via ps):
--pool-max <n>                  Maximum concurrent connections (integer >= 1)
--pool-idle-timeout <seconds>   Close connections idle this many seconds
--pool-connection-timeout <seconds>  Seconds to wait when establishing a connection
--pool-max-lifetime <seconds>   Maximum connection lifetime in seconds (0 = no maximum)
--pool-prepare <bool>           Prepared statements: true, false, 1 or 0

## Help
${bunPgMcpFile} --mode cli --help
${bunPgMcpFile} --mode cli --help pg_list_tables

## Execution Examples
List configured databases:
${bunPgMcpFile} --mode cli --tool pg_db_list

List schemas:
${bunPgMcpFile} --mode cli --tool pg_list_schemas --database production

List tables:
${bunPgMcpFile} --mode cli --tool pg_list_tables --schema public --database default

Describe table:
${bunPgMcpFile} --mode cli --tool pg_describe_table --schema public --table users --database default

Read-only query:
${bunPgMcpFile} --mode cli --tool pg_execute_query --query "SELECT id FROM users LIMIT 10" --database default

## Output
Output is JSON envelope:
{
  "tool": "<name>",
  "durationMs": 0,
  "timestamp": "ISO",
  "result": ...,
  "error": "..."
}
Credentials are redacted in URLs.

## MCP Server Capabilities
The same tools are also available over the Model Context Protocol for MCP clients (e.g. Cursor, Claude Desktop):
- stdio mode (default): ${bunPgMcpFile} --mode stdio
- Streamable HTTP mode: ${bunPgMcpFile} --mode http [--http-host <host>] [--http-port <port>]
  Endpoint: http://<host>:<port>/mcp (defaults: 0.0.0.0:3838)

All tools listed by --help are registered as MCP tools with identical names and argument schemas.
An MCP prompt \`gen_types\` (optional args: database, schema, tables) generates TypeScript types for tables.

Prefer MCP mode for persistent interactive sessions inside an MCP client; use CLI mode for one-shot scripted calls.

## REST API Mode
The same tools are also exposed over plain HTTP for clients that do not speak MCP (scripts, CI jobs, web apps). Start the server:
${bunPgMcpFile} --mode rest [--rest-host <host>] [--rest-port <port>] [--api-token <token>]
Default port is 3839; the bind host depends on authentication (below).

### Authentication
Every protected route requires a Bearer token supplied via \`--api-token\` or the PG_MCP_API_TOKEN environment variable. The token is never persisted into the config file. Send it as an Authorization header on each request:
Authorization: Bearer <token>
Missing or invalid tokens get a 401 JSON body before any handler runs. If no token is configured the server binds loopback-only by default (fail closed); pass an explicit non-loopback --rest-host to expose it (a warning is printed).

### Endpoints
- POST /api/invoke   Invoke any registered tool. Body: { "tool": "<name>", "args": { ... } }. Returns the same JSON envelope as CLI mode.
- GET  /api/tools    List every registered tool with name, description and argument names (behind auth).
- GET  /healthz      Liveness probe returning version + databaseCount only, no secrets (no auth required).

Response envelope (success):
{ "tool": "<name>", "durationMs": 0, "timestamp": "ISO", "result": ... }
Response envelope (failure):
{ "tool": "<name>", "durationMs": 0, "timestamp": "ISO", "error": "..." }

Status mapping: 200 success; 401 missing/invalid auth; 404 unknown tool; 400 malformed body or validation failure; 500 runtime failure. Credentials are redacted in URLs exactly like CLI/MCP, and read-only query enforcement is inherited unchanged (write attempts fail). Defaults: request bodies up to 1 MiB, per-request invoke timeout of 30 s.

### REST Examples
Invoke a tool (authenticated):
curl -s http://<host>:<port>/api/invoke \\
  -H "Authorization: Bearer <token>" \\
  -H "Content-Type: application/json" \\
  -d '{"tool":"pg_db_list","args":{}}'

List registered tools:
curl -s http://<host>:<port>/api/tools -H "Authorization: Bearer <token>"

Health check (no auth required):
curl -s http://<host>:<port>/healthz
`);
}

function printRestSkill() {
  const bunPgMcpFile = getBunPgMcpFile();
  console.log(`---
name: pg-mcp-rest
description: Use bun-pg-mcp REST mode to invoke PostgreSQL tools over HTTP with JSON responses.
---

# pg-mcp REST API Usage

## Purpose
This skill teaches an agent how to use bun-pg-mcp in \`--mode rest\` to invoke PostgreSQL tools over plain HTTP and receive JSON responses.

## Start the server
${bunPgMcpFile} --mode rest [--rest-host <host>] [--rest-port <port>] [--api-token <token>]

Default port is \`3839\`. The bind host depends on authentication: without a token the server binds loopback only (\`127.0.0.1\`) unless an explicit non-loopback \`--rest-host\` is passed, in which case it warns. With a token the requested host wins, defaulting to \`0.0.0.0\`.

## Authentication
Every protected route requires a Bearer token supplied via \`--api-token\` or the \`PG_MCP_API_TOKEN\` environment variable. The token is never persisted into the config file. Send it on each request:
Authorization: Bearer <token>

Missing or invalid tokens get a \`401\` JSON body (\`{ "error": "Invalid or missing bearer token" }\`) before any handler runs. \`GET /healthz\` is open and needs no token.

## Endpoints
- \`POST /api/invoke\`   Invoke any registered tool. Body: \`{ "tool": "<name>", "args": { ... } }\`. Returns the same JSON envelope as CLI mode.
- \`GET  /api/tools\`    List every registered tool with name, description and argument names (behind auth).
- \`GET  /healthz\`      Liveness probe returning \`status\`, \`version\`, \`databaseCount\` and \`singleDatabase\`; no secrets and no auth required.

Response envelope (success):
{ "tool": "<name>", "durationMs": 0, "timestamp": "ISO", "result": ... }
Response envelope (failure):
{ "tool": "<name>", "durationMs": 0, "timestamp": "ISO", "error": "..." }

Status mapping: 200 success; 401 missing/invalid auth; 404 unknown tool; 400 malformed body or validation failure; 500 runtime failure.

## Examples
Invoke a tool using an environment token:
curl -s http://<host>:<port>/api/invoke \\
  -H "Authorization: Bearer $PG_MCP_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"tool":"pg_db_list","args":{}}'

List schemas on a database:
curl -s http://<host>:<port>/api/invoke \\
  -H "Authorization: Bearer $PG_MCP_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"tool":"pg_list_schemas","args":{"database":"default"}}'

Run a read-only query:
curl -s http://<host>:<port>/api/invoke \\
  -H "Authorization: Bearer $PG_MCP_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"tool":"pg_execute_query","args":{"query":"SELECT 1","database":"default"}}'

List registered tools:
curl -s http://<host>:<port>/api/tools -H "Authorization: Bearer $PG_MCP_API_TOKEN"

Health check (no auth required):
curl -s http://<host>:<port>/healthz

## Behavior Notes
- Tool names and argument schemas are identical to MCP and CLI modes; discover the live catalog with \`GET /api/tools\`.
- Credentials are redacted in URLs exactly like CLI/MCP, and read-only query enforcement is inherited unchanged (write attempts fail).
- Default request body limit is 1 MiB; oversized bodies are rejected before the handler runs.
- The per-request invoke timeout is 30 s: an expired request answers with a failure envelope, but the query is not cancelled on PostgreSQL. To cancel server-side, add \`statement_timeout\` (milliseconds) to the database URL, e.g. \`?statement_timeout=120000\`.
- In single-database mode (\`--single-database\`, \`PG_MCP_SINGLE_DATABASE=1\`, or config \`singleDatabase\`), the \`pg_db_*\` tools and \`get_url\` are omitted from \`/api/tools\` and the invoke path, and no tool accepts a \`database\` argument.
- Configuration is read from \`PG_MCP_CONFIG_PATH\` (default \`$HOME/.config/pg-mcp/config.json\`); the \`databases\` map defines connection URLs, and \`defaultDatabase\` selects the default when a tool call omits \`database\`.
`);
}

function printMainHelp() {
  console.log(`pg-mcp - PostgreSQL Model Context Protocol server

Usage:
  pg-mcp                              Start stdio MCP server (default)
  pg-mcp --mode stdio                 Start stdio MCP server
  pg-mcp --mode http [--http-host <host>] [--http-port <port>]
                                      Start Streamable HTTP MCP server
  pg-mcp --mode rest [--rest-host <host>] [--rest-port <port>] [--api-token <token>]
                                      Start REST API server (POST /api/invoke)
  pg-mcp --mode cli --tool <name> [--database <name>] [--key value...]
                                      Run a tool via CLI (JSON output)
  pg-mcp --mode cli --skill          Print the CLI skill documentation
  pg-mcp --mode rest --skill         Print the REST API skill documentation
  pg-mcp --version                    Print version and exit
  pg-mcp --help                       Print this help
  pg-mcp --help <tool>                Print help for a specific CLI tool
  pg-mcp --mode cli --help            List CLI tools
  pg-mcp --mode cli --help <tool>     Print help for a specific CLI tool

Flags:
  --mode <mode>          stdio (default), http, cli or rest
  --http-host <host>     HTTP host for http mode (default 0.0.0.0)
  --http-port <port>     HTTP port for http mode (default 3838)
  --rest-host <host>     Bind host for rest mode (defaults per auth; see below)
  --rest-port <port>     Port for rest mode (default 3839)
  --api-token <token>    Bearer token for rest mode (or PG_MCP_API_TOKEN env var)
                         No token -> binds loopback only unless a non-loopback host is requested
  --single-database      Enable single-database mode (serve exactly one fixed database)
  --database-url <url>   Runtime fixed database; implies single-database mode and wins
                         over every other declaration. Runtime-only, never persisted.
  --pool-max <n>         Maximum concurrent connections (overrides config, URL and env;
                         visible in process arguments via ps)
  --pool-idle-timeout <seconds>        Close connections idle this many seconds
  --pool-connection-timeout <seconds>  Seconds to wait when establishing a connection
  --pool-max-lifetime <seconds>        Maximum connection lifetime in seconds
  --pool-prepare <bool>  Prepared statements: true, false, 1 or 0
  --skill                Print the mode-specific skill documentation (cli or rest) and exit
  --version              Print version and exit
  --help, -h [tool]      Print this help, or help for a specific CLI tool

Single-database mode:
  Serves exactly one fixed database: the pg_db_* management tools and get_url are
  omitted, and no tool carries a database parameter. Declare it three ways;
  precedence is CLI > env > config:
    --single-database             CLI flag (highest precedence)
    PG_MCP_SINGLE_DATABASE=1      env var; an explicit falsy value (false, 0, empty)
                                  disables the mode, overriding a config true
    "singleDatabase": true        config key (lowest precedence)
  The fixed database is the config's defaultDatabase entry, which must be set and
  must name a configured database. --database-url <url> implies the mode and wins
  over all of them (runtime-only, never persisted; the config's databases map is
  ignored). CAVEAT: a URL in argv is visible via ps, so the env var remains the
  safer channel for secrets. The mode applies to all transports (stdio, http,
  rest, cli); in cli mode passing --database is a hard error. The config
  auto-reload watcher is disabled, so a restart is the only way to change the
  fixed database.

Query timeouts:
  There is no pg-mcp query-timeout flag or config key. Add PostgreSQL's
  statement_timeout (milliseconds) to a database URL, e.g.
  ?statement_timeout=120000 or ?options=-c%20statement_timeout%3D120000.
  The server cancels statements that exceed it (SQLSTATE 57014). Applies per
  database entry and takes effect on restart.

Config: PG_MCP_CONFIG_PATH or $HOME/.config/pg-mcp/config.json
`);
}

async function loadEnvFile(filePath: string) {
  try {
    const env = await Bun.file(filePath).text();
    env.split("\n").forEach((line) => {
      const [key, value] = line.split("=");
      if (key && value) {
        process.env[key.trim()] = value.trim();
      }
    });
  } catch (error) {
    console.error(`Failed to load environment file at ${filePath}:`, error);
  }
}
const cwd = process.cwd();
const envFile = resolve(cwd, ".env");
const envFileExists = await Bun.file(envFile).exists();
if (envFileExists) {
  await loadEnvFile(envFile);
}

if (Bun.main === import.meta.path) {
  const args = parseMainArgs(Bun.argv.slice(2));

  if (args.version) {
    console.log(version);
    process.exit(0);
  }
  if ((args.help || args.helpTool) && args.mode !== "cli") {
    if (args.helpTool) {
      printToolHelp(args.helpTool);
    } else {
      printMainHelp();
    }
    process.exit(0);
  }
  if (args.skill && args.mode === "rest") {
    printRestSkill();
    process.exit(0);
  }
  if (args.mode === "stdio") {
    // Shared core: one config manager + pool with auto-reload wired once (or
    // deliberately not, in single-database mode), and clean pooled-connection
    // teardown on SIGINT/SIGTERM before exit.
    const core = await buildCore({
      singleDatabase: args.singleDatabase,
      databaseUrl: args.databaseUrl,
      pool: args.pool,
    });
    installGracefulShutdown(() => core.pool.closeAll());
    const server = createMcpServer({ version, ...core });
    await server.connect(new StdioServerTransport());
  } else if (args.mode === "rest") {
    // Shared core: one config manager + pool with auto-reload wired once, plus
    // clean pooled-connection teardown on SIGINT/SIGTERM before exit.
    const core = await buildCore({
      singleDatabase: args.singleDatabase,
      databaseUrl: args.databaseUrl,
      pool: args.pool,
    });
    installGracefulShutdown(() => core.pool.closeAll());
    const token = args.apiToken ?? process.env.PG_MCP_API_TOKEN;
    const app = createRestApp({
      configManager: core.configManager,
      pool: core.pool,
      token,
      version,
      mode: core.mode,
      poolCli: core.poolCli,
    });
    const bind = resolveBindHost(args.restHost || undefined, Boolean(token));
    if (bind.warning) console.error(bind.warning);
    const port = Number(args.restPort || "3839");
    // Banner goes to stderr too: stdout stays clean for consumers piping it
    // (per-request structured logs land on stderr as well).
    app.listen(port, bind.host, () => {
      console.error(`REST server listening at http://${bind.host}:${port}/api/invoke`);
    });
  } else if (args.mode === "cli") {
    const parsed = parseCliArgs(Bun.argv.slice(2));
    if (parsed.args?.skill) {
      printSkill();
      process.exit(0);
    }
    if (parsed.help) {
      printHelp();
      process.exit(0);
    }
    if (parsed.helpTool) {
      printToolHelp(parsed.helpTool);
      process.exit(0);
    }
    if (!parsed.tool) {
      console.error("Error: --tool is required for CLI mode");
      printHelp();
      process.exit(1);
    }
    if (parsed.format !== "json") {
      const err = {
        tool: parsed.tool,
        durationMs: 0,
        timestamp: new Date().toISOString(),
        error: `Unsupported format '${parsed.format}'. Only 'json' is supported.`,
      };
      console.log(JSON.stringify(err, null, 2));
      process.exit(0);
    }
    if (parsed.verbose) {
      console.error(
        `CLI: running tool ${parsed.tool} with args ${JSON.stringify(parsed.args)}`,
      );
    }
    try {
      const result = await runTool(parsed.tool, parsed.args, parsed.verbose, {
        singleDatabase: args.singleDatabase,
        databaseUrl: args.databaseUrl,
        pool: args.pool,
      });
      console.log(JSON.stringify(result, null, 2));
    } catch (err) {
      // Hard errors (e.g. --database in single-database mode, a misconfigured
      // lockdown, an invalid config) render as a clear message, not a stack.
      console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  } else if (args.mode === "http") {
    const host = String(args.httpHost || "0.0.0.0");
    const port = String(args.httpPort || "3838");
    // The mode is a process property: resolve it once at startup so every
    // session server derives the same tool surface. The per-session instance
    // model is unchanged — each session still gets its own server; only the
    // fixed database's in-memory config is shared when --database-url is used.
    const configManager = buildConfigManager(args.databaseUrl);
    const config = await configManager.loadConfig();
    validatePoolConfiguration(config, { env: process.env, cli: args.pool });
    const mode = resolveMode(
      { singleDatabase: args.singleDatabase, databaseUrl: args.databaseUrl },
      process.env,
      config,
    );
    if (mode.singleDatabase) {
      confirmFixedDatabase(mode, config);
    }
    const app = express();
    app.use(express.json());

    // Map to store transports by session ID
    const transports: { [sessionId: string]: StreamableHTTPServerTransport } =
      {};

    // Handle POST requests for client-to-server communication
    app.post("/mcp", async (req, res) => {
      // Check for existing session ID
      const sessionId = req.headers["mcp-session-id"] as string | undefined;
      let transport: StreamableHTTPServerTransport;

      if (sessionId && transports[sessionId]) {
        // Reuse existing transport
        transport = transports[sessionId];
      } else if (!sessionId && isInitializeRequest(req.body)) {
        // New initialization request
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sessionId) => {
            // Store the transport by session ID
            transports[sessionId] = transport;
          },
          // DNS rebinding protection is disabled by default for backwards compatibility. If you are running this server
          // locally, make sure to set:
          // enableDnsRebindingProtection: true,
          // allowedHosts: ['127.0.0.1'],
        });

        // Clean up transport when closed
        transport.onclose = () => {
          if (transport.sessionId) {
            delete transports[transport.sessionId];
          }
        };
        // The mode-aware surface is derived per session server from the
        // process-wide mode; the fixed database's in-memory config is shared
        // only when --database-url supplied it.
        const server = mode.fixedDatabaseUrl
          ? createMcpServer({ configManager, mode, poolCli: args.pool })
          : createMcpServer({ mode, poolCli: args.pool });
        // Connect to the MCP server
        await server.connect(transport);
      } else {
        // Invalid request
        res.status(400).json({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Bad Request: No valid session ID provided",
          },
          id: null,
        });
        return;
      }

      // Handle the request
      await transport.handleRequest(req, res, req.body);
    });

    // Reusable handler for GET and DELETE requests
    const handleSessionRequest = async (
      req: express.Request,
      res: express.Response,
    ) => {
      const sessionId = req.headers["mcp-session-id"] as string | undefined;
      if (!sessionId || !transports[sessionId]) {
        res.status(400).send("Invalid or missing session ID");
        return;
      }

      const transport = transports[sessionId];
      await transport.handleRequest(req, res);
    };

    // Handle GET requests for server-to-client notifications via SSE
    app.get("/mcp", handleSessionRequest);

    // Handle DELETE requests for session termination
    app.delete("/mcp", handleSessionRequest);

    app.listen(Number(port), host, () => {
      console.log(`MCP server listening at http://${host}:${port}/mcp`);
    });
  }
}
