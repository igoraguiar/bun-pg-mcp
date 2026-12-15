import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { createMcpServer } from "../src/server.js";
import { ConfigManager } from "../src/config.js";
import { SqlPool } from "../src/sql-pool.js";
import { promises as fs } from "fs";
import { join } from "path";

let TEST_CONFIG_PATH: string;
// Servers built by these tests, so afterEach can stop watchers and close pooled
// clients instead of leaking handles between tests.
const builtServers: Array<{ configManager: ConfigManager; pool: SqlPool }> = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function writeConfig(databases: Record<string, { url: string; ttl: number }>): Promise<void> {
  await fs.writeFile(
    TEST_CONFIG_PATH,
    JSON.stringify({ databases, autoReload: true }, null, 2),
    "utf8"
  );
}

describe("createMcpServer — config watcher", () => {
  beforeEach(async () => {
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-server-");
    TEST_CONFIG_PATH = join(tempDir, "config.json");
  });

  afterEach(async () => {
    for (const entry of builtServers) {
      entry.configManager.stopWatching();
      entry.pool.closeAll();
    }
    builtServers.length = 0;
    try {
      await fs.unlink(TEST_CONFIG_PATH);
      await fs.rmdir(TEST_CONFIG_PATH.split("/").slice(0, -1).join("/"));
    } catch {
      // Ignore errors if the file/dir is already gone
    }
  });

  function makeServer(mode?: { singleDatabase: boolean }) {
    const configManager = new ConfigManager(TEST_CONFIG_PATH);
    const pool = new SqlPool();
    builtServers.push({ configManager, pool });
    const server = createMcpServer(
      mode ? { configManager, pool, mode } : { configManager, pool }
    );
    return { configManager, pool, server };
  }

  it("does not start the config watcher in single-database mode", async () => {
    const url = "postgresql://u:***@localhost:5432/db";
    await writeConfig({ default: { url, ttl: 60000 } });
    const { pool } = makeServer({ singleDatabase: true });
    // Give any (incorrectly started) watcher time to initialize before the
    // config change, so the assertion below cannot pass by missing the event.
    await sleep(250);
    const clientBefore = pool.get(url);
    // Drop the database from the config: a running watcher would reconcile and
    // evict the pooled client, so the next get() would return a new instance.
    await writeConfig({});
    await sleep(500);
    expect(pool.get(url)).toBe(clientBefore);
  });

  it("starts the config watcher when the mode is off", async () => {
    const url = "postgresql://u:***@localhost:5432/db";
    await writeConfig({ default: { url, ttl: 60000 } });
    const { pool } = makeServer(); // mode off (default)
    await sleep(250); // let the watcher initialize
    const clientBefore = pool.get(url);
    await writeConfig({});
    // Poll for the eviction a running watcher performs (inotify + 100ms debounce).
    let evicted = false;
    for (let i = 0; i < 20 && !evicted; i++) {
      await sleep(100);
      evicted = pool.get(url) !== clientBefore;
    }
    expect(evicted).toBe(true);
  });
});