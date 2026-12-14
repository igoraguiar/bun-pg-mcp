import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { buildCore, installGracefulShutdown } from "../src/bootstrap.js";
import { ConfigManager } from "../src/config.js";
import type { Config } from "../src/config.js";
import { SqlPool } from "../src/sql-pool.js";
import type { ModeCliArgs } from "../src/mode.js";
import type { PoolCliArgs } from "../src/pool-config.js";
import { promises as fs } from "fs";
import { join } from "path";

const ORIGINAL_CONFIG_PATH = process.env.PG_MCP_CONFIG_PATH;
const ORIGINAL_POSTGRES_URL = process.env.POSTGRES_URL;
const ORIGINAL_SINGLE_DATABASE_ENV = process.env.PG_MCP_SINGLE_DATABASE;

let TEST_CONFIG_PATH: string;
// Cores built by these tests, so afterEach can stop watchers and close pooled
// clients instead of leaking handles between tests.
const builtCores: Array<{ configManager: ConfigManager; pool: SqlPool }> = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function writeConfig(config: Config): Promise<void> {
  await fs.writeFile(TEST_CONFIG_PATH, JSON.stringify(config, null, 2), "utf8");
}

describe("buildCore", () => {
  beforeEach(async () => {
    // Point the config at a temp path: buildCore's ConfigManager resolves via
    // PG_MCP_CONFIG_PATH, and without this loadConfig() would take its
    // bootstrap branch and write ~/.config/pg-mcp/config.json as a side effect.
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-bootstrap-");
    TEST_CONFIG_PATH = join(tempDir, "config.json");
    process.env.PG_MCP_CONFIG_PATH = TEST_CONFIG_PATH;
    delete process.env.POSTGRES_URL;
    // Start each test with the env source unset so only the tests that opt in
    // can declare the mode through it.
    delete process.env.PG_MCP_SINGLE_DATABASE;
  });

  afterEach(async () => {
    if (ORIGINAL_CONFIG_PATH !== undefined) {
      process.env.PG_MCP_CONFIG_PATH = ORIGINAL_CONFIG_PATH;
    } else {
      delete process.env.PG_MCP_CONFIG_PATH;
    }
    if (ORIGINAL_POSTGRES_URL !== undefined) {
      process.env.POSTGRES_URL = ORIGINAL_POSTGRES_URL;
    } else {
      delete process.env.POSTGRES_URL;
    }
    if (ORIGINAL_SINGLE_DATABASE_ENV !== undefined) {
      process.env.PG_MCP_SINGLE_DATABASE = ORIGINAL_SINGLE_DATABASE_ENV;
    } else {
      delete process.env.PG_MCP_SINGLE_DATABASE;
    }

    for (const core of builtCores) {
      core.configManager.stopWatching();
      core.pool.closeAll();
    }
    builtCores.length = 0;

    try {
      await fs.unlink(TEST_CONFIG_PATH);
      await fs.rmdir(TEST_CONFIG_PATH.split("/").slice(0, -1).join("/"));
    } catch {
      // Ignore errors if the file/dir is already gone
    }
  });

  async function buildTrackedCore(
    cli: ModeCliArgs & { pool?: PoolCliArgs } = {},
  ) {
    const core = await buildCore(cli);
    builtCores.push(core);
    return core;
  }

  it("returns a wired config manager and pool pair", async () => {
    const core = await buildTrackedCore();
    expect(core.configManager).toBeInstanceOf(ConfigManager);
    expect(core.pool).toBeInstanceOf(SqlPool);
  });

  it("gives independent pools to independent cores", async () => {
    const a = await buildTrackedCore();
    const b = await buildTrackedCore();
    expect(a.pool).not.toBe(b.pool);
    expect(a.configManager).not.toBe(b.configManager);
  });

  it("resolves single-database mode from the config key", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: true,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore();
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("leaves the mode off when the config does not declare it", async () => {
    await writeConfig({
      databases: {
        a: { url: "postgresql://u:***@localhost:5432/a", ttl: 60000 },
        b: { url: "postgresql://u:***@localhost:5432/b", ttl: 60000 },
      },
      autoReload: false,
    });
    const core = await buildTrackedCore();
    expect(core.mode.singleDatabase).toBe(false);
  });

  it("resolves single-database mode from the CLI flag", async () => {
    // The config does not declare the mode; the CLI flag does. The fixed
    // database still has to be valid.
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore({ singleDatabase: true });
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("resolves single-database mode from the environment variable", async () => {
    process.env.PG_MCP_SINGLE_DATABASE = "true";
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore();
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("lets an explicit falsy env value disable the mode, overriding a config true", async () => {
    process.env.PG_MCP_SINGLE_DATABASE = "false";
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: true,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore();
    expect(core.mode.singleDatabase).toBe(false);
  });

  it("resolves the CLI flag over an explicit falsy env value", async () => {
    process.env.PG_MCP_SINGLE_DATABASE = "false";
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore({ singleDatabase: true });
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("refuses to start when defaultDatabase is unset, even with one database configured", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: true,
      // defaultDatabase deliberately absent
    });
    await expect(buildTrackedCore()).rejects.toThrow(/defaultDatabase/);
  });

  it("refuses to start when defaultDatabase names a missing entry", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: true,
      defaultDatabase: "missing",
    });
    await expect(buildTrackedCore()).rejects.toThrow(/defaultDatabase/);
  });

  it("fails startup naming a malformed pool environment variable", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
    });
    process.env.PG_MCP_POOL_MAX = "nonsense";
    try {
      await expect(buildTrackedCore()).rejects.toThrow(/PG_MCP_POOL_MAX/);
    } finally {
      delete process.env.PG_MCP_POOL_MAX;
    }
  });

  it("fails startup naming a malformed pool URL parameter", async () => {
    await writeConfig({
      databases: {
        default: {
          url: "postgresql://u:***@localhost:5432/db?max=abc",
          ttl: 60000,
        },
      },
      autoReload: false,
    });
    await expect(buildTrackedCore()).rejects.toThrow(/max.*connection URL/);
  });

  it("fails startup on a camelCase pool URL near-miss", async () => {
    await writeConfig({
      databases: {
        default: {
          url: "postgresql://u:***@localhost:5432/db?idleTimeout=20",
          ttl: 60000,
        },
      },
      autoReload: false,
    });
    await expect(buildTrackedCore()).rejects.toThrow(
      /idle_timeout.*seconds/,
    );
  });

  it("fails startup naming an invalid pool flag", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
    });
    await expect(
      buildTrackedCore({ pool: { max: "nonsense" } }),
    ).rejects.toThrow(/--pool-max/);
  });

  it("exposes the parsed pool flags on the built core", async () => {
    await writeConfig({ databases: {}, autoReload: false });
    const core = await buildTrackedCore({ pool: { max: "4", prepare: "false" } });
    expect(core.poolCli).toEqual({ max: "4", prepare: "false" });
  });

  it("fails startup when two entries sharing a URL have conflicting pool settings", async () => {
    await writeConfig({
      databases: {
        primary: {
          url: "postgresql://u:***@localhost:5432/shared",
          ttl: 60000,
          pool: { max: 2 },
        },
        replica: {
          url: "postgresql://u:***@localhost:5432/shared",
          ttl: 60000,
          pool: { max: 4 },
        },
      },
      autoReload: false,
    });
    await expect(buildTrackedCore()).rejects.toThrow(/primary.*replica/);
  });

  it("logs the mode and the fixed database on startup", async () => {
    await writeConfig({
      databases: { mydb: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: true,
      defaultDatabase: "mydb",
    });
    const logged: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      await buildTrackedCore();
    } finally {
      spy.mockRestore();
    }
    const output = logged.join("\n");
    expect(output).toContain("single-database mode");
    expect(output).toContain("mydb");
  });

  it("does not start the config watcher in single-database mode", async () => {
    const url = "postgresql://u:***@localhost:5432/db";
    await writeConfig({
      databases: { default: { url, ttl: 60000 } },
      autoReload: true,
      singleDatabase: true,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore();
    // Give any (incorrectly started) watcher time to initialize before the
    // config change, so the assertion below cannot pass by missing the event.
    await sleep(250);
    const clientBefore = core.pool.get(url);
    // Drop the database from the config: a running watcher would reconcile and
    // evict the pooled client, so the next get() would return a new instance.
    await writeConfig({
      databases: {},
      autoReload: true,
      singleDatabase: true,
      defaultDatabase: "default",
    });
    await sleep(500);
    expect(core.pool.get(url)).toBe(clientBefore);
  });

  it("still reconciles the pool on config changes when the mode is off", async () => {
    const url = "postgresql://u:***@localhost:5432/db";
    await writeConfig({
      databases: { default: { url, ttl: 60000 } },
      autoReload: true,
    });
    const core = await buildTrackedCore();
    await sleep(250); // let the watcher initialize
    const clientBefore = core.pool.get(url);
    await writeConfig({ databases: {}, autoReload: true });
    // Poll for the eviction a running watcher performs (inotify + 100ms debounce).
    let evicted = false;
    for (let i = 0; i < 20 && !evicted; i++) {
      await sleep(100);
      evicted = core.pool.get(url) !== clientBefore;
    }
    expect(evicted).toBe(true);
  });

  it("--database-url implies single-database mode and sets the fixed URL", async () => {
    const url = "postgresql://user:secretpw@localhost:5432/mydb";
    const core = await buildTrackedCore({ databaseUrl: url });
    expect(core.mode.singleDatabase).toBe(true);
    expect(core.mode.fixedDatabaseUrl).toBe(url);
  });

  it("--database-url wins over an explicit falsy env value", async () => {
    process.env.PG_MCP_SINGLE_DATABASE = "false";
    const core = await buildTrackedCore({
      databaseUrl: "postgresql://user:secretpw@localhost:5432/mydb",
    });
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("--database-url wins over a config false", async () => {
    await writeConfig({
      databases: { default: { url: "postgresql://u:***@localhost:5432/db", ttl: 60000 } },
      autoReload: false,
      singleDatabase: false,
      defaultDatabase: "default",
    });
    const core = await buildTrackedCore({
      databaseUrl: "postgresql://user:secretpw@localhost:5432/mydb",
    });
    expect(core.mode.singleDatabase).toBe(true);
  });

  it("rejects an invalid connection string at startup", async () => {
    await expect(
      buildTrackedCore({ databaseUrl: "not-a-valid-url" })
    ).rejects.toThrow(/connection string/i);
    await expect(
      buildTrackedCore({ databaseUrl: "http://localhost:5432/db" })
    ).rejects.toThrow(/connection string/i);
  });

  it("presents the fixed database via an in-memory config, ignoring the file", async () => {
    // A different config lives on disk; the fixed database must win.
    await writeConfig({
      databases: { filedb: { url: "postgresql://u:***@localhost:5432/filedb", ttl: 60000 } },
      autoReload: false,
    });
    const url = "postgresql://user:secretpw@localhost:5432/mydb";
    const core = await buildTrackedCore({ databaseUrl: url });
    const config = await core.configManager.loadConfig();
    expect(config?.defaultDatabase).toBe("default");
    expect(config?.databases.default?.url).toBe(url);
    expect(config?.databases.default?.ttl).toBe(60000);
    expect(config?.databases.filedb).toBeUndefined();
  });

  it("never persists the URL and needs no config file", async () => {
    const core = await buildTrackedCore({
      databaseUrl: "postgresql://user:secretpw@localhost:5432/mydb",
    });
    expect(core.mode.singleDatabase).toBe(true);
    // The temp config path was never created: the URL is runtime-only.
    expect(await Bun.file(TEST_CONFIG_PATH).exists()).toBe(false);
  });

  it("logs the fixed database name from the URL without credentials", async () => {
    const logged: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      await buildTrackedCore({
        databaseUrl: "postgresql://user:secretpw@localhost:5432/mydb",
      });
    } finally {
      spy.mockRestore();
    }
    const output = logged.join("\n");
    expect(output).toContain("single-database mode");
    expect(output).toContain("mydb");
    expect(output).not.toContain("secretpw");
  });
});

interface HarnessState {
  closed: number;
  exitCode: number | null;
}

function harness(closeAll: () => void) {
  const registered: Array<{ signal: string; handler: () => void }> = [];
  const state: HarnessState = { closed: 0, exitCode: null };
  const handler = installGracefulShutdown(
    () => {
      closeAll();
      state.closed += 1;
    },
    {
      register: (signal, h) => registered.push({ signal, handler: h }),
      unregister: () => {},
      exit: (code) => {
        state.exitCode = code;
      },
    },
  );
  return { registered, handler, state };
}

describe("installGracefulShutdown", () => {
  it("registers both long-lived server signals once each", () => {
    const { registered } = harness(() => {});
    expect(registered.map((r) => r.signal).sort()).toEqual([
      "SIGINT",
      "SIGTERM",
    ]);
  });

  it("closes pooled connections and exits cleanly on a shutdown signal", () => {
    let poolClosed = false;
    const pool = new SqlPool();
    const { registered, state } = harness(() => {
      poolClosed = true;
      pool.closeAll();
    });
    const sigint = registered.find((r) => r.signal === "SIGINT");
    expect(sigint).toBeDefined();
    sigint!.handler();
    expect(poolClosed).toBe(true);
    expect(state.closed).toBe(1);
    expect(state.exitCode).toBe(0);
  });

  it("still exits cleanly even when closeAll throws", () => {
    const { handler, state } = harness(() => {
      throw new Error("pool already gone");
    });
    expect(() => handler()).not.toThrow();
    expect(state.exitCode).toBe(0);
  });
});
