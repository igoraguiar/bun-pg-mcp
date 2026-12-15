import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { promises as fs } from "fs";
import { join } from "path";
import { parseCliArgs, runTool } from "../src/cli.js";

const ORIGINAL_CONFIG_PATH = process.env.PG_MCP_CONFIG_PATH;
const ORIGINAL_SINGLE_DATABASE_ENV = process.env.PG_MCP_SINGLE_DATABASE;

describe("CLI arg parser", () => {
  it("parses tool name", () => {
    const args = parseCliArgs(["--mode", "cli", "--tool", "pg_list_tables"]);
    expect(args.tool).toBe("pg_list_tables");
  });

  it("parses dynamic flags into args object", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_list_tables",
      "--schema",
      "public",
    ]);
    expect(args.args).toEqual({ schema: "public" });
  });

  it("coerces numbers", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_db_add",
      "--ttl",
      "60000",
    ]);
    expect(args.args.ttl).toBe(60000);
    expect(typeof args.args.ttl).toBe("number");
  });

  it("coerces booleans", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_list_tables",
      "--flag",
      "true",
    ]);
    expect(args.args.flag).toBe(true);
  });

  it("detects general help", () => {
    const args = parseCliArgs(["--mode", "cli", "--help"]);
    expect(args.help).toBe(true);
    expect(args.tool).toBeNull();
  });

  it("detects tool-specific help", () => {
    const args = parseCliArgs(["--mode", "cli", "--help", "pg_list_tables"]);
    expect(args.helpTool).toBe("pg_list_tables");
  });

  it("parses verbose flag", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_list_tables",
      "--verbose",
    ]);
    expect(args.verbose).toBe(true);
  });

  it("parses format flag", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_list_tables",
      "--format",
      "json",
    ]);
    expect(args.format).toBe("json");
  });

  it("parses global database flag and overrides args", () => {
    const args = parseCliArgs([
      "--mode",
      "cli",
      "--tool",
      "pg_list_tables",
      "--database",
      "prod",
      "--schema",
      "public",
    ]);
    expect(args.args.database).toBe("prod");
  });
});

describe("CLI runner in single-database mode", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp("/tmp/pg-mcp-cli-mode-");
    process.env.PG_MCP_CONFIG_PATH = join(dir, "config.json");
    // Isolate the env declaration source so only the inputs each test sets
    // can declare the mode.
    delete process.env.PG_MCP_SINGLE_DATABASE;
  });

  afterEach(async () => {
    if (ORIGINAL_CONFIG_PATH === undefined) delete process.env.PG_MCP_CONFIG_PATH;
    else process.env.PG_MCP_CONFIG_PATH = ORIGINAL_CONFIG_PATH;
    if (ORIGINAL_SINGLE_DATABASE_ENV === undefined) delete process.env.PG_MCP_SINGLE_DATABASE;
    else process.env.PG_MCP_SINGLE_DATABASE = ORIGINAL_SINGLE_DATABASE_ENV;
    await fs.rm(dir, { recursive: true, force: true });
  });

  /** Write a config declaring single-database mode with a valid fixed database. */
  async function writeModeConfig(): Promise<void> {
    await fs.writeFile(
      join(dir, "config.json"),
      JSON.stringify({
        databases: { prod: { url: "postgresql://u:p@127.0.0.1:1/db", ttl: 60000 } },
        autoReload: false,
        singleDatabase: true,
        defaultDatabase: "prod",
      }),
      "utf8",
    );
  }

  it("rejects --database in config-declared single-database mode with a clear error", async () => {
    await writeModeConfig();
    await expect(
      runTool("pg_list_tables", { database: "prod" }, false, {}),
    ).rejects.toThrow(/--database/);
  });

  it("rejects --database when the --single-database CLI flag declares the mode", async () => {
    await expect(
      runTool("pg_list_tables", { database: "prod" }, false, { singleDatabase: true }),
    ).rejects.toThrow(/--database/);
  });

  it("rejects --database when --database-url implies the mode", async () => {
    await expect(
      runTool(
        "pg_list_tables",
        { database: "prod" },
        false,
        { databaseUrl: "postgresql://u:p@127.0.0.1:1/db" },
      ),
    ).rejects.toThrow(/--database/);
  });

  it("accepts --database when the mode is off (control)", async () => {
    // No mode source declared: the flag is honored and the tool runs. The
    // unreachable URL makes the handler fail, but the invocation is NOT
    // rejected for carrying a database argument.
    const envelope = await runTool("pg_get_server_version", { database: "prod" }, false, {});
    expect(envelope.tool).toBe("pg_get_server_version");
    expect(envelope.error ?? "").not.toMatch(/--database/);
  });

  it("fails loudly when the mode is on but defaultDatabase is unset", async () => {
    await fs.writeFile(
      join(dir, "config.json"),
      JSON.stringify({
        databases: { prod: { url: "postgresql://u:p@127.0.0.1:1/db", ttl: 60000 } },
        autoReload: false,
        singleDatabase: true,
      }),
      "utf8",
    );
    await expect(runTool("pg_list_tables", {}, false, {})).rejects.toThrow(/defaultDatabase/);
  });
});
