import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { promises as fs } from "fs";
import { join } from "path";
import { ConfigManager } from "../src/config";
import { SqlPool } from "../src/sql-pool";
import { invokeTool } from "../src/invoke";
import { listToolCatalog } from "../src/handlers";

const POOL_ENV_VARS = [
  "PG_MCP_POOL_MAX",
  "PG_MCP_POOL_IDLE_TIMEOUT",
  "PG_MCP_POOL_CONNECTION_TIMEOUT",
  "PG_MCP_POOL_MAX_LIFETIME",
  "PG_MCP_POOL_PREPARE",
] as const;
const savedEnv: Record<string, string | undefined> = {};

let tempDir: string;
let configPath: string;
let configManager: ConfigManager;
let pool: SqlPool;

async function writeConfig(config: unknown): Promise<void> {
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
}

describe("database management tools — pool surface", () => {
  beforeEach(async () => {
    for (const name of POOL_ENV_VARS) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    tempDir = await fs.mkdtemp("/tmp/pg-mcp-handlers-");
    configPath = join(tempDir, "config.json");
    configManager = new ConfigManager(configPath);
    pool = new SqlPool();
  });

  afterEach(async () => {
    pool.closeAll();
    for (const name of POOL_ENV_VARS) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name];
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("pg_db_list shows effective values from config, URL, env, and defaults with sources", async () => {
    await writeConfig({
      databases: {
        tuned: {
          url: "postgresql://user:secret@host/db?max=6&idle_timeout=20",
          ttl: 60000,
          pool: { max: 4, prepare: false },
        },
        inherited: {
          url: "postgresql://user:secret@other/db",
          ttl: 60000,
        },
      },
      autoReload: false,
    });
    process.env.PG_MCP_POOL_MAX = "3";
    process.env.PG_MCP_POOL_IDLE_TIMEOUT = "15";

    const env = await invokeTool("pg_db_list", {}, { configManager, pool });

    expect(env.error).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain("secret");
    const listed = (env.result as any[]).sort((a, b) => a.name.localeCompare(b.name));
    expect(listed).toEqual([
      {
        name: "inherited",
        url: "postgresql://user:***@other/db",
        ttl: 60000,
        pool: {
          max: 3,
          idleTimeout: 15,
          connectionTimeout: 30,
          maxLifetime: 0,
          prepare: true,
        },
        poolSources: {
          max: "env",
          idleTimeout: "env",
          connectionTimeout: "default",
          maxLifetime: "default",
          prepare: "default",
        },
      },
      {
        name: "tuned",
        url: "postgresql://user:***@host/db?max=6&idle_timeout=20",
        ttl: 60000,
        pool: {
          max: 4,
          idleTimeout: 20,
          connectionTimeout: 30,
          maxLifetime: 0,
          prepare: false,
        },
        poolSources: {
          max: "config",
          idleTimeout: "url",
          connectionTimeout: "default",
          maxLifetime: "default",
          prepare: "config",
        },
      },
    ]);
  });

  it("pg_db_list applies CLI pool flags through the shared resolver", async () => {
    await writeConfig({
      databases: {
        prod: { url: "postgresql://user:secret@host/db", ttl: 60000 },
      },
      autoReload: false,
    });

    const env = await invokeTool(
      "pg_db_list",
      {},
      { configManager, pool, poolCli: { max: "7", prepare: "0" } },
    );

    const [entry] = env.result as any[];
    expect(entry.pool.max).toBe(7);
    expect(entry.pool.prepare).toBe(false);
    expect(entry.poolSources.max).toBe("cli");
    expect(entry.poolSources.prepare).toBe("cli");
  });

  it("pg_db_add accepts and persists a pool block and creates the new client immediately", async () => {
    await writeConfig({ databases: {}, autoReload: false });
    const url = "postgresql://user:secret@host/db";

    const env = await invokeTool(
      "pg_db_add",
      { name: "added", url, pool: { max: 2, idleTimeout: 10 } },
      { configManager, pool },
    );

    expect(env.error).toBeUndefined();
    expect(env.result).toMatchObject({
      name: "added",
      url: "postgresql://user:***@host/db",
      pool: { max: 2, idleTimeout: 10 },
    });
    const saved = await configManager.getConfig("added");
    expect(saved.pool).toEqual({ max: 2, idleTimeout: 10 });
    expect(pool.hasClient(url)).toBe(true);
  });

  it("pg_db_add rejects an invalid pool block with the same bounds as the config file", async () => {
    await writeConfig({ databases: {}, autoReload: false });
    const url = "postgresql://user:secret@host/db";

    for (const poolArg of [
      { max: 0 },
      { max: 1.5 },
      { idleTimeout: -1 },
      { prepare: "false" },
    ]) {
      const env = await invokeTool(
        "pg_db_add",
        { name: "bad", url, pool: poolArg },
        { configManager, pool },
      );
      expect(env.error).toMatch(/^Invalid arguments:/);
    }
    const config = await configManager.loadConfig();
    expect(config?.databases.bad).toBeUndefined();
  });

  it("pg_db_update persists a pool block, merges partial updates, and keeps the live client", async () => {
    const url = "postgresql://user:secret@host/db";
    await writeConfig({
      databases: {
        prod: { url, ttl: 60000, pool: { idleTimeout: 20 } },
      },
      autoReload: false,
    });
    const clientBefore = pool.get(url);

    const env = await invokeTool(
      "pg_db_update",
      { name: "prod", pool: { max: 5 } },
      { configManager, pool },
    );

    expect(env.error).toBeUndefined();
    expect(env.result).toMatchObject({
      name: "prod",
      pool: { max: 5, idleTimeout: 20 },
    });
    expect((env.result as any).notice).toMatch(/rebuilt|restart/i);
    const saved = await configManager.getConfig("prod");
    expect(saved.pool).toEqual({ max: 5, idleTimeout: 20 });
    expect(pool.hasClient(url)).toBe(true);
    expect(pool.get(url)).toBe(clientBefore);
  });

  it("pg_db_update rejects an invalid pool block and leaves the config unchanged", async () => {
    const url = "postgresql://user:secret@host/db";
    await writeConfig({
      databases: {
        prod: { url, ttl: 60000, pool: { max: 2 } },
      },
      autoReload: false,
    });

    const env = await invokeTool(
      "pg_db_update",
      { name: "prod", pool: { max: 0 } },
      { configManager, pool },
    );

    expect(env.error).toMatch(/^Invalid arguments:/);
    expect((await configManager.getConfig("prod")).pool).toEqual({ max: 2 });
  });

  it("pg_db_update on a not-yet-connected database gives no stale-rebuild notice", async () => {
    const url = "postgresql://user:secret@host/db";
    await writeConfig({
      databases: { prod: { url, ttl: 60000 } },
      autoReload: false,
    });

    const env = await invokeTool(
      "pg_db_update",
      { name: "prod", pool: { max: 5 } },
      { configManager, pool },
    );

    expect(env.error).toBeUndefined();
    expect((env.result as any).notice).toBeUndefined();
    expect(pool.hasClient(url)).toBe(true);
  });

  it("tool schemas expose the pool block on pg_db_add and pg_db_update", () => {
    const tools = listToolCatalog();
    for (const name of ["pg_db_add", "pg_db_update"]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.args).toContain("pool");
    }
  });
});
