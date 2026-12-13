import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import type { Server } from "http";
import { promises as fs } from "fs";
import { join } from "path";
import { SQL } from "bun";
import { createRestApp } from "../src/rest.js";
import { invokeTool } from "../src/invoke.js";
import { ConfigManager } from "../src/config.js";
import { SqlPool } from "../src/sql-pool.js";
import type { ResolvedMode } from "../src/mode.js";
import { startPostgresContainer } from "./_utils_/db-container";

/**
 * Live-database integration proofs over the REST surface (ticket 06).
 *
 * These drive the security-critical guarantees that must hold against a REAL
 * PostgreSQL database — not mocks — through the exact endpoints an external
 * client would use: read-only enforcement on writes arriving over the network,
 * credential redaction on every response path, and multi-database resolution
 * parity with CLI/MCP.
 *
 * Unlike tests/rest.test.ts (which fakes config + pool to prove HTTP wiring),
 * this suite injects the REAL ConfigManager (backed by a temp on-disk file) and
 * REAL SqlPool so that Zod validation, name resolution, redaction and READ ONLY
 * transaction enforcement all run un-mocked. Only the socket seam is reused.
 */

const TOKEN = "rest-integration-bearer-token";

let cleanup: () => Promise<void>;
let liveUri: string; // container connection URI used as the live database target

beforeAll(async () => {
  console.log("Starting PostgreSQL container for REST integration...");
  const container = await startPostgresContainer();
  cleanup = container.cleanup;
  liveUri = container.connectionString;
}, 120_000);

afterAll(async () => {
  if (cleanup) await cleanup();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Write a deterministic on-disk config and return a manager bound to it. */
async function makeConfigManager(
  databases: Record<string, { url: string; ttl?: number }>,
  defaultDatabase?: string,
  singleDatabase?: boolean,
): Promise<{ cm: ConfigManager; path: string }> {
  const dir = await fs.mkdtemp("/tmp/pg-mcp-rest-int-");
  const path = join(dir, "config.json");
  const body: Record<string, unknown> = { databases, autoReload: false };
  if (defaultDatabase !== undefined) body.defaultDatabase = defaultDatabase;
  if (singleDatabase !== undefined) body.singleDatabase = singleDatabase;
  await fs.writeFile(path, JSON.stringify(body), "utf8");
  return { cm: new ConfigManager(path), path };
}

async function withLiveServer(
  deps: { configManager: ConfigManager; pool: SqlPool; mode?: ResolvedMode },
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const app = createRestApp({ ...deps, token: TOKEN, version: "test" });
  const server: Server = await new Promise((resolvePromise) => {
    const s = app.listen(0, "127.0.0.1", () => resolvePromise(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    // Close pooled connections so no idle DB sockets outlive the server.
    deps.pool.closeAll();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

async function invoke(base: string, body: unknown): Promise<Response> {
  return fetch(`${base}/api/invoke`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** Strip volatile envelope fields (timing/timestamp) for cross-transport comparison. */
function payload(env: any): Record<string, unknown> {
  return {
    tool: env.tool,
    hasResult: "result" in env,
    result: "result" in env ? env.result : null,
    error: "error" in env ? env.error : null,
  };
}

// ---------------------------------------------------------------------------
// 1. Read-only enforcement still blocks writes arriving over the network
// ---------------------------------------------------------------------------
describe("REST live-DB read-only enforcement", () => {
  it("rejects a write attempt via pg_execute_query with the READ ONLY transaction error", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      // A DDL statement is unambiguously blocked inside a READ ONLY transaction —
      // no pre-existing object required, and PG answers with its read-only guard.
      const res = await invoke(base, {
        tool: "pg_execute_query",
        args: { query: "CREATE TABLE rest_ro_probe (id integer)", database: "prod" },
      });
      expect(res.status).toBe(500);
      const env: any = await res.json();
      expect(env.tool).toBe("pg_execute_query");
      expect("result" in env).toBe(false);
      expect(typeof env.error).toBe("string");
      expect(env.error).toMatch(/read.only/i);
      expect(JSON.stringify(env)).not.toContain(liveUri.split("@")[1] ?? "");
      void fs.unlink(path).catch(() => {});
    });
  });

  it("lets a SELECT through the same endpoint succeed against the live database", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      const res = await invoke(base, {
        tool: "pg_execute_query",
        args: { query: "SELECT version() AS v", database: "prod" },
      });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(Array.isArray(env.result)).toBe(true);
      expect(String(env.result[0]?.v ?? "")).toContain("PostgreSQL");
      void fs.unlink(path).catch(() => {});
    });
  });
});

// ---------------------------------------------------------------------------
// 2. Credential redaction on every REST response path
// ---------------------------------------------------------------------------
describe("REST live-DB credential redaction", () => {
  // The container URI embeds test_user:test_pass@host/db — the password must never leak.
  const PASSWORD = "test_pass";

  it("redacts get_url output over REST identically to other transports", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      const res = await invoke(base, { tool: "get_url", args: { database: "prod" } });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(typeof env.result).toBe("string");
      expect(env.result).not.toContain(PASSWORD);
      expect(env.result).toContain("***");
      // Host/database name still surface so clients can locate the endpoint.
      expect(env.result).toMatch(/localhost|127\.0\.0\.1/);
      void fs.unlink(path).catch(() => {});
    });
  });

  it("redacts every configured-db URL in pg_db_list over REST", async () => {
    const { cm, path } = await makeConfigManager({
      alpha: { url: liveUri },
      beta: { url: liveUri },
    });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      const res = await invoke(base, { tool: "pg_db_list", args: {} });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(Array.isArray(env.result)).toBe(true);
      expect(env.result.length).toBe(2);
      for (const entry of env.result) {
        expect(entry.url).not.toContain(PASSWORD);
        expect(entry.url).toContain("***");
      }
      expect(JSON.stringify(env)).not.toContain(PASSWORD);
      void fs.unlink(path).catch(() => {});
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Database resolution parity asserted over REST
// ---------------------------------------------------------------------------
// Database-resolution parity: REST must resolve exactly like CLI/MCP because all
// three transports share the same resolver (resolveDatabaseName in handlers.ts).
// We prove this by driving identical inputs over the network and through the shared
// invocation core (invokeTool — the CLI path) against the SAME deps and asserting the
// envelopes agree on payload.
describe("REST live-DB database resolution parity vs shared CLI path", () => {
  it("honors the single-database optional argument rule identically to CLI", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      // No explicit `database` -> resolves to the sole configured db and connects.
      const httpEnv: any = await (await invoke(base, { tool: "pg_get_server_version", args: {} })).json();
      expect(httpEnv.result).toContain("PostgreSQL");
      const cliEnv = await invokeTool("pg_get_server_version", {}, { configManager: cm, pool });
      expect(payload(httpEnv)).toEqual(payload(cliEnv));
      void fs.unlink(path).catch(() => {});
    });
  });

  it("resolves multiple databases without an explicit name exactly as CLI does (deterministic fallback)", async () => {
    const { cm, path } = await makeConfigManager({
      alpha: { url: liveUri },
      beta: { url: liveUri },
    });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      // Two dbs configured, no explicit name. The shared resolver deterministically
      // falls back to a single target; REST must produce the SAME envelope as CLI.
      const httpEnv: any = await (await invoke(base, { tool: "get_url", args: {} })).json();
      const cliEnv = await invokeTool("get_url", {}, { configManager: cm, pool });
      expect(payload(httpEnv)).toEqual(payload(cliEnv));
      // And that resolved target is redacted like every other transport.
      if ("result" in httpEnv) expect(String((httpEnv as any).result)).not.toContain("test_pass");
      void fs.unlink(path).catch(() => {});
    });
  });

  it("honors the default-database fallback identically to CLI", async () => {
    // `replica` is the configured default and points at a LIVE db; `primary`
    // points at an unreachable URI. If resolution did not honor the default,
    // invoking without a database would fail to connect — so success proves the
    // fallback picked `replica`, and REST matches the CLI path on this choice.
    const brokenUri = "postgresql://u:p@127.0.0.1:1/nodb";
    const { cm, path } = await makeConfigManager(
      { primary: { url: brokenUri }, replica: { url: liveUri } },
      "replica",
    );
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      const httpEnv: any = await (await invoke(base, { tool: "pg_get_server_version", args: {} })).json();
      expect(httpEnv.result).toContain("PostgreSQL");
      const cliEnv = await invokeTool("pg_get_server_version", {}, { configManager: cm, pool });
      expect(payload(httpEnv)).toEqual(payload(cliEnv));
      void fs.unlink(path).catch(() => {});
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Read-only introspection tools return correct data through REST vs live DB
// ---------------------------------------------------------------------------
describe("REST live-DB read-only introspection returns real data", () => {
  it("lists and describes seeded objects created directly on the live database", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } });
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool }, async (base) => {
      // Seed a table + row directly against the live db via the same pool the app uses.
      const client: SQL = pool.get(liveUri);
      await client`CREATE TABLE IF NOT EXISTS rest_probe_t (id serial PRIMARY KEY, name text)`;
      await client`INSERT INTO rest_probe_t (name) VALUES ('alpha'), ('beta')`;

      try {
        const listRes = await invoke(base, {
          tool: "pg_list_tables",
          args: { schema: "public" },
        });
        expect(listRes.status).toBe(200);
        const listEnv: any = await listRes.json();
        expect(Array.isArray(listEnv.result)).toBe(true);
        const tableNames = listEnv.result.map((t: any) => t.table_name);
        expect(tableNames).toContain("rest_probe_t");

        const descRes = await invoke(base, {
          tool: "pg_describe_table",
          args: { schema: "public", table: "rest_probe_t" },
        });
        expect(descRes.status).toBe(200);
        const descEnv: any = await descRes.json();
        expect(descEnv.result.table_name).toBe("rest_probe_t");
        const cols = descEnv.result.columns.map((c: any) => c.column_name);
        expect(cols).toEqual(expect.arrayContaining(["id", "name"]));

        // Row-count read through the query endpoint confirms real data flows back.
        const countRes = await invoke(base, {
          tool: "pg_execute_query",
          args: { query: "SELECT COUNT(*)::int AS n FROM rest_probe_t" },
        });
        expect(countRes.status).toBe(200);
        const countEnv: any = await countRes.json();
        expect(Number(countEnv.result[0]?.n)).toBeGreaterThanOrEqual(2);
      } finally {
        await client`DROP TABLE IF EXISTS rest_probe_t`;
      }
      void fs.unlink(path).catch(() => {});
    });
  });
});

// ---------------------------------------------------------------------------
// 5. Single-database mode holds over REST against a live database
// ---------------------------------------------------------------------------
// The lockdown must survive the real stack: real Zod validation, real name
// resolution, real redaction and PG's READ ONLY guard — not just the faked
// black-box wiring. The fixed database is the config's defaultDatabase entry.
describe("REST live-DB single-database mode", () => {
  const PASSWORD = "test_pass";
  const MODE: ResolvedMode = { singleDatabase: true };

  it("serves a successful pg_execute_query against the fixed database with no database argument", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } }, "prod", true);
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool, mode: MODE }, async (base) => {
      const res = await invoke(base, {
        tool: "pg_execute_query",
        args: { query: "SELECT version() AS v" },
      });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(Array.isArray(env.result)).toBe(true);
      expect(String(env.result[0]?.v ?? "")).toContain("PostgreSQL");
      // Redaction holds for the fixed database's URL on the success path too.
      expect(JSON.stringify(env)).not.toContain(PASSWORD);
      void fs.unlink(path).catch(() => {});
    });
  });

  it("keeps read-only enforcement unchanged: writes to the fixed database are rejected", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } }, "prod", true);
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool, mode: MODE }, async (base) => {
      const res = await invoke(base, {
        tool: "pg_execute_query",
        args: { query: "CREATE TABLE rest_mode_ro_probe (id integer)" },
      });
      expect(res.status).toBe(500);
      const env: any = await res.json();
      expect(env.tool).toBe("pg_execute_query");
      expect("result" in env).toBe(false);
      expect(typeof env.error).toBe("string");
      expect(env.error).toMatch(/read.only/i);
      // The fixed database's credentials never leak into the error envelope.
      expect(JSON.stringify(env)).not.toContain(PASSWORD);
      void fs.unlink(path).catch(() => {});
    });
  });

  it("rejects a database argument over REST in single-database mode", async () => {
    const { cm, path } = await makeConfigManager({ prod: { url: liveUri } }, "prod", true);
    const pool = new SqlPool();
    await withLiveServer({ configManager: cm, pool, mode: MODE }, async (base) => {
      const res = await invoke(base, {
        tool: "pg_get_server_version",
        args: { database: "prod" },
      });
      expect(res.status).toBe(400);
      const env: any = await res.json();
      expect(env.error).toMatch(/^Invalid arguments:/);
      void fs.unlink(path).catch(() => {});
    });
  });
});
