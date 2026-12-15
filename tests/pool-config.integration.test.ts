import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "fs";
import { join } from "path";
import { startPostgresContainer } from "./_utils_/db-container";
import {
  countClientBackends,
  openBackendObserver,
  peakBackendsWhile,
} from "./_utils_/backend-counter";
import { ConfigManager } from "../src/config";
import { SqlPool } from "../src/sql-pool";
import { invokeTool, type ToolEnvelope } from "../src/invoke";

/**
 * The tracer bullet, end to end (ticket 01): an operator writes a `pool` block
 * into the config file, and pg-mcp never opens more than that many concurrent
 * connections to that database. Everything between — validation on load, the
 * pure resolver, the handler funnel, the single construction site — is covered by
 * these assertions rather than by any of its parts in isolation.
 */
let cleanup: () => Promise<void>;
let connectionString: string;

beforeAll(async () => {
  const container = await startPostgresContainer();
  cleanup = container.cleanup;
  connectionString = container.connectionString;
}, 120000);

afterAll(async () => {
  if (cleanup) {
    await cleanup();
  }
});

describe("pool block in the config file, end to end", () => {
  test("caps concurrent connections at the configured maximum", async () => {
    // A real config file on disk: nothing here reaches past the operator-facing
    // surface, so a break anywhere between the file and Bun's pool shows up.
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-pool-e2e-");
    const configManager = new ConfigManager(join(tempDir, "config.json"));
    await fs.writeFile(
      join(tempDir, "config.json"),
      JSON.stringify({
        databases: {
          testdb: { url: connectionString, ttl: 60000, pool: { max: 2 } },
        },
        autoReload: false,
        defaultDatabase: "testdb",
      }),
      "utf8",
    );

    const pool = new SqlPool();
    const observer = openBackendObserver(connectionString);

    try {
      const { peak, elapsedMs, result } = await peakBackendsWhile(observer, () =>
        Promise.all(
          Array.from({ length: 4 }, () =>
            invokeTool(
              "pg_execute_query",
              { query: "SELECT pg_sleep(1)", database: "testdb" },
              { configManager, pool },
            ),
          ),
        ),
      );
      const envelopes = result as ToolEnvelope[];

      // Every invocation actually succeeded — a fast failure would otherwise make
      // the cap assertion vacuously true.
      expect(envelopes.map((e) => e.error)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      // Four one-second read-only queries through a two-connection pool take two
      // waves: the extras queued instead of opening more connections. A pool that
      // ignored the config would run all four at once and open ten.
      expect(elapsedMs).toBeGreaterThanOrEqual(1800);
      expect(peak).toBeLessThanOrEqual(2);
    } finally {
      await observer.end();
      pool.closeAll();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30000);

  test("applies a CLI pool flag to a runtime connection string with no config file", async () => {
    // The fixed database is presented via an in-memory config exactly as
    // --database-url does; the pool flag is injected as the resolver's CLI layer.
    const configManager = ConfigManager.forFixedDatabase({
      databases: { default: { url: connectionString, ttl: 60000 } },
      autoReload: false,
      defaultDatabase: "default",
    });
    const pool = new SqlPool();

    try {
      const started = performance.now();
      const envelopes = (await Promise.all(
        Array.from({ length: 2 }, () =>
          invokeTool(
            "pg_execute_query",
            { query: "SELECT pg_sleep(1)" },
            { configManager, pool, poolCli: { max: "1" } },
          ),
        ),
      )) as ToolEnvelope[];
      const elapsedMs = performance.now() - started;

      expect(envelopes.map((e) => e.error)).toEqual([undefined, undefined]);
      expect(elapsedMs).toBeGreaterThanOrEqual(1800);
    } finally {
      pool.closeAll();
    }
  }, 30000);

  test("pg_db_add with a pool block applies it to the new client immediately", async () => {
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-pool-add-e2e-");
    const configPath = join(tempDir, "config.json");
    await fs.writeFile(
      configPath,
      JSON.stringify({ databases: {}, autoReload: false }),
      "utf8",
    );
    const configManager = new ConfigManager(configPath);
    const pool = new SqlPool();

    try {
      const added = (await invokeTool(
        "pg_db_add",
        { name: "added", url: connectionString, pool: { max: 1 } },
        { configManager, pool },
      )) as ToolEnvelope;
      expect(added.error).toBeUndefined();

      const started = performance.now();
      const envelopes = (await Promise.all(
        Array.from({ length: 2 }, () =>
          invokeTool(
            "pg_execute_query",
            { query: "SELECT pg_sleep(1)", database: "added" },
            { configManager, pool },
          ),
        ),
      )) as ToolEnvelope[];
      const elapsedMs = performance.now() - started;

      expect(envelopes.map((e) => e.error)).toEqual([undefined, undefined]);
      expect(elapsedMs).toBeGreaterThanOrEqual(1800);
    } finally {
      pool.closeAll();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30000);

  test("accepts the full pool block without breaking queries and applies idleTimeout", async () => {
    // Every pool option set at once, read from a real file through the resolver
    // into Bun's SQL client. `idleTimeout` is observable thanks to ticket 02's
    // finding that it closes idle connections after N seconds — so this proves
    // the option reached Bun rather than merely passing schema validation.
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-pool-options-e2e-");
    const configManager = new ConfigManager(join(tempDir, "config.json"));
    await fs.writeFile(
      join(tempDir, "config.json"),
      JSON.stringify({
        databases: {
          testdb: {
            url: connectionString,
            ttl: 60000,
            pool: {
              max: 2,
              idleTimeout: 2,
              connectionTimeout: 5,
              maxLifetime: 60,
              prepare: false,
            },
          },
        },
        autoReload: false,
        defaultDatabase: "testdb",
      }),
      "utf8",
    );

    const pool = new SqlPool();
    const observer = openBackendObserver(connectionString);

    try {
      const first = (await invokeTool(
        "pg_execute_query",
        { query: "SELECT 1 AS n", database: "testdb" },
        { configManager, pool },
      )) as ToolEnvelope;
      expect(first.error).toBeUndefined();

      // A connection was opened by the query...
      expect(await countClientBackends(observer)).toBeGreaterThan(0);

      // ...and idleTimeout: 2 closes it within a few seconds.
      const deadline = Date.now() + 8000;
      let backends = await countClientBackends(observer);
      while (backends > 0 && Date.now() < deadline) {
        await Bun.sleep(200);
        backends = await countClientBackends(observer);
      }
      expect(backends).toBe(0);

      // The database still answers queries normally with prepare disabled.
      const second = (await invokeTool(
        "pg_execute_query",
        { query: "SELECT 2 AS n", database: "testdb" },
        { configManager, pool },
      )) as ToolEnvelope;
      expect(second.error).toBeUndefined();
    } finally {
      await observer.end();
      pool.closeAll();
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30000);
});
