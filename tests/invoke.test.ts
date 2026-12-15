import { describe, it, expect } from "bun:test";
import { invokeTool, type InvocationDeps } from "../src/invoke.js";
import type { ConfigManager } from "../src/config.js";
import type { SqlPool } from "../src/sql-pool.js";

interface DepOverrides {
  databases?: Record<string, { url: string; ttl?: number }>;
  getConfigError?: Error | null;
  queryRejects?: boolean;
}

/**
 * Build a fake dependency pair so tool execution can be exercised without any
 * live database or on-disk configuration file. Only the methods touched by the
 * chosen tools are implemented.
 */
function makeDeps(overrides: DepOverrides = {}): InvocationDeps {
  const cfg = overrides.databases ?? {};
  const configManager = {
    async loadConfig() {
      return { databases: cfg, autoReload: false };
    },
    async getConfig(name: string) {
      if (overrides.getConfigError) throw overrides.getConfigError;
      const entry = cfg[name];
      if (!entry) throw new Error(`Database '${name}' not found`);
      return { url: entry.url, ttl: entry.ttl ?? 60000 };
    },
  } as unknown as ConfigManager;

  const pool = {
    get(_url: string) {
      const client = {
        async query(): Promise<any[]> {
          if (overrides.queryRejects) throw new Error("db down");
          return [];
        },
      };
      return client;
    },
  } as unknown as SqlPool;

  void overrides.queryRejects;
  return { configManager, pool };
}

function assertEnvelopeShape(env: any) {
  expect(typeof env.tool).toBe("string");
  expect(typeof env.durationMs).toBe("number");
  expect(Number.isNaN(Date.parse(env.timestamp))).toBe(false);
  // Exactly one of result / error is present.
  const hasResult = "result" in env;
  const hasError = "error" in env;
  expect(hasResult !== hasError).toBe(true);
}

describe("invokeTool", () => {
  it("returns an error envelope for an unknown tool name", async () => {
    const env = await invokeTool(
      "no_such_tool",
      {},
      makeDeps({ databases: {} }),
    );
    expect(env.error).toBe("Tool no_such_tool not found");
    expect(env.result).toBeUndefined();
    expect(env.durationMs).toBe(0);
  });

  it("rejects invalid arguments with the Zod message before running the handler", async () => {
    const env = await invokeTool(
      "pg_describe_table",
      { schema: "public" }, // missing required `table`
      makeDeps({}),
    );
    expect(env.error).toMatch(/^Invalid arguments:/);
    expect(env.result).toBeUndefined();
    expect(env.durationMs).toBe(0);
  });

  it("runs a registered tool and returns its result in the canonical envelope", async () => {
    const env = await invokeTool(
      "pg_db_list",
      {},
      makeDeps({
        databases: {
          prod: { url: "postgresql://user:secret@host/db", ttl: 60000 },
        },
      }),
    );
    assertEnvelopeShape(env);
    expect(env.error).toBeUndefined();
    // pg_db_list redacts credentials — assert the leak path is closed.
    expect(JSON.stringify(env)).not.toContain("secret");
    expect(env.result).toEqual([
      {
        name: "prod",
        url: "postgresql://user:***@host/db",
        ttl: 60000,
        pool: {
          max: 10,
          idleTimeout: 0,
          connectionTimeout: 30,
          maxLifetime: 0,
          prepare: true,
        },
        poolSources: {
          max: "default",
          idleTimeout: "default",
          connectionTimeout: "default",
          maxLifetime: "default",
          prepare: "default",
        },
      },
    ]);
  });

  it("wraps runtime failures as an error envelope carrying only the message", async () => {
    const env = await invokeTool(
      "pg_get_server_version",
      { database: "prod" },
      makeDeps({
        databases: { prod: { url: "postgresql://user:pw@h/db" } },
        getConfigError: new Error("boom"),
      }),
    );
    assertEnvelopeShape(env);
    expect(env.error).toBe("boom");
    expect(env.result).toBeUndefined();
  });
});
