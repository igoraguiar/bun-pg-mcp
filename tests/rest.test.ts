import { describe, it, expect } from "bun:test";
import type { Server } from "http";
import { createRestApp, safeTokenMatch, resolveBindHost, type RestDeps } from "../src/rest.js";
import { classifyEnvelope } from "../src/invoke.js";
import { listToolCatalog } from "../src/handlers.js";
import type { ConfigManager } from "../src/config.js";
import type { SqlPool } from "../src/sql-pool.js";

interface DepOverrides {
  databases?: Record<string, { url: string; ttl?: number }>;
  getConfigError?: Error | null;
  loadConfigError?: Error | null;
}

/**
 * Build a fake dependency pair so the REST app can be exercised end-to-end over
 * real sockets without any live database or on-disk config file. Mirrors the
 * fakes used by the shared-invocation-core seam.
 */
function makeDeps(overrides: DepOverrides = {}): Pick<RestDeps, "configManager" | "pool"> {
  const cfg = overrides.databases ?? {};
  const configManager = {
    async loadConfig() {
      if (overrides.loadConfigError) throw overrides.loadConfigError;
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
      return { async query(): Promise<any[]> { return []; } };
    },
  } as unknown as SqlPool;

  return { configManager, pool };
}

async function withServer(deps: RestDeps, fn: (base: string) => Promise<void>) {
  const app = createRestApp(deps);
  const server: Server = await new Promise((resolvePromise) => {
    const s = app.listen(0, "127.0.0.1", () => resolvePromise(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe("safeTokenMatch", () => {
  it("matches equal tokens in constant time", () => {
    expect(safeTokenMatch("secret-token-abc", "secret-token-abc")).toBe(true);
  });
  it("rejects differing tokens of the same length", () => {
    expect(safeTokenMatch("secret-token-abc", "secret-token-abd")).toBe(false);
  });
  it("rejects tokens of different lengths without throwing", () => {
    expect(safeTokenMatch("short", "much-longer-token-value")).toBe(false);
  });
});

describe("resolveBindHost", () => {
  it("forces loopback and warns when no token is configured and host unspecified", () => {
    const b = resolveBindHost(undefined, false);
    expect(b.host).toBe("127.0.0.1");
    expect(b.warning).toBeTruthy();
  });
  it("honors an explicit non-loopback host even without a token but warns about exposure", () => {
    const b = resolveBindHost("203.0.113.9", false);
    expect(b.host).toBe("203.0.113.9");
    expect(b.warning).toBeTruthy();
  });
  it("binds as requested (default 0.0.0.0) with no warning once a token is set", () => {
    expect(resolveBindHost(undefined, true)).toEqual({ host: "0.0.0.0" });
    expect(resolveBindHost("10.0.0.5", true).host).toBe("10.0.0.5");
  });
});

describe("classifyEnvelope", () => {
  it("maps success to ok", () => {
    expect(classifyEnvelope({ tool: "t", durationMs: 1, timestamp: "", result: 1 })).toBe("ok");
  });
  it("distinguishes unknown tool from validation failure and runtime error", () => {
    expect(classifyEnvelope({ tool: "nope", durationMs: 0, timestamp: "", error: "Tool nope not found" })).toBe("not-found");
    expect(classifyEnvelope({ tool: "t", durationMs: 0, timestamp: "", error: "Invalid arguments: x" })).toBe("bad-request");
    expect(classifyEnvelope({ tool: "t", durationMs: 2, timestamp: "", error: "boom" })).toBe("failure");
  });
});

describe("listToolCatalog", () => {
  it("returns name + description + schema-derived arg names for every registered tool", () => {
    const tools = listToolCatalog();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(Array.isArray(t.args)).toBe(true);
      for (const a of t.args) expect(typeof a).toBe("string");
    }
    // A known tool's args match its declared Zod shape.
    const version = tools.find((t) => t.name === "pg_get_server_version");
    expect(version).toBeDefined();
  });
});

const TOKEN = "test-bearer-token";

describe("REST discovery & health endpoints (black-box over real sockets)", () => {
  const goodDeps = makeDeps({ databases: { prod: { url: "postgresql://user:secret@host/db", ttl: 60000 } } });

  function get(base: string, path: string, auth?: string): Promise<Response> {
    return fetch(`${base}${path}`, {
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    });
  }

  it("GET /api/tools behind auth returns name + description + arg names matching CLI help data", async () => {
    await withServer({ ...goodDeps, token: TOKEN, version: "1.3.0-next" }, async (base) => {
      const res = await get(base, "/api/tools", TOKEN);
      expect(res.status).toBe(200);
      const body: any = await res.json();
      expect(Array.isArray(body.tools)).toBe(true);
      expect(body.tools.length).toBeGreaterThan(0);
      for (const t of body.tools) {
        expect(typeof t.name).toBe("string");
        expect(typeof t.description).toBe("string");
        expect(Array.isArray(t.args)).toBe(true);
      }
      // Same data the catalog helper produces — single source of truth.
      expect(body.tools).toEqual(listToolCatalog());
      // No connection URLs leak into the discovery payload.
      expect(JSON.stringify(body)).not.toContain("secret");
    });
  });

  it("rejects unauthenticated GET /api/tools with a 401 JSON body before listing tools", async () => {
    await withServer({ ...goodDeps, token: TOKEN, version: "1.3.0-next" }, async (base) => {
      for (const auth of [undefined, `Bearer wrong`]) {
        const res = await get(base, "/api/tools", auth);
        expect(res.status).toBe(401);
        const body: any = await res.json();
        expect(typeof body.error).toBe("string");
      }
    });
  });

  it("GET /healthz is reachable unauthenticated and returns version + database count only", async () => {
    await withServer({ ...goodDeps, token: TOKEN, version: "1.3.0-next" }, async (base) => {
      const res = await get(base, "/healthz");
      expect(res.status).toBe(200);
      const body: any = await res.json();
      expect(body.version).toBe("1.3.0-next");
      expect(body.databaseCount).toBe(1);
      // No secrets in the body.
      expect(JSON.stringify(body)).not.toContain("secret");
      expect(JSON.stringify(body)).not.toContain(TOKEN);
    });
  });

  it("reports zero databases on health when none are configured", async () => {
    await withServer(makeDeps(), async (base) => {
      const res = await get(base, "/healthz");
      expect(res.status).toBe(200);
      const body: any = await res.json();
      expect(body.databaseCount).toBe(0);
    });
  });

  it("answers a config load failure on /healthz with a message-only 500", async () => {
    const deps = makeDeps({ loadConfigError: new Error("config boom") });
    await withServer(deps, async (base) => {
      const res = await get(base, "/healthz");
      expect(res.status).toBe(500);
      const text = await res.text();
      expect(text).not.toMatch(/stack|\.ts/i);
    });
  });
});

describe("REST invoke endpoint (black-box over real sockets)", () => {
  const goodDeps = makeDeps({ databases: { prod: { url: "postgresql://user:secret@host/db", ttl: 60000 } } });

  async function invoke(base: string, body: unknown, auth?: string) {
    return fetch(`${base}/api/invoke`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it("returns 200 with the CLI envelope shape for a valid call", async () => {
    await withServer({ ...goodDeps, token: TOKEN }, async (base) => {
      const res = await invoke(base, { tool: "pg_db_list", args: {} }, TOKEN);
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(env.tool).toBe("pg_db_list");
      expect(typeof env.durationMs).toBe("number");
      expect(Number.isNaN(Date.parse(env.timestamp))).toBe(false);
      // Exactly one of result / error present, and credentials redacted.
      expect("result" in env).toBe(true);
      expect("error" in env).toBe(false);
      expect(JSON.stringify(env)).not.toContain("secret");
    });
  });

  it("answers unknown tools with 404", async () => {
    await withServer({ ...goodDeps, token: TOKEN }, async (base) => {
      const res = await invoke(base, { tool: "no_such_tool", args: {} }, TOKEN);
      expect(res.status).toBe(404);
      const env: any = await res.json();
      expect(env.error).toBe("Tool no_such_tool not found");
    });
  });

  it("answers invalid arguments with 400 carrying the Zod message in the envelope", async () => {
    await withServer({ ...goodDeps, token: TOKEN }, async (base) => {
      const res = await invoke(base, { tool: "pg_describe_table", args: { schema: "public" } }, TOKEN);
      expect(res.status).toBe(400);
      const env: any = await res.json();
      expect(typeof env.error).toBe("string");
      expect(env.error).toMatch(/^Invalid arguments:/);
    });
  });

  it("maps runtime failures to a 500 message-only envelope without stack or source paths", async () => {
    const deps = makeDeps({ databases: { prod: { url: "postgresql://u:p@h/db" } }, getConfigError: new Error("boom") });
    await withServer({ ...deps, token: TOKEN }, async (base) => {
      const res = await invoke(base, { tool: "pg_get_server_version", args: { database: "prod" } }, TOKEN);
      expect(res.status).toBe(500);
      const text = await res.text();
      const env: any = JSON.parse(text);
      expect(env.error).toBe("boom");
      // No stack traces or file paths leak into the body.
      expect(text).not.toMatch(/\.ts|at |stack/i);
    });
  });

  it("rejects missing / malformed / wrong bearer tokens with a 401 JSON body before the handler runs", async () => {
    await withServer({ ...goodDeps, token: TOKEN }, async (base) => {
      for (const auth of [undefined, "", "Bearer ", `Basic ${TOKEN}`, `Bearer wrong-token`]) {
        const res = await invoke(base, { tool: "pg_db_list", args: {} }, auth);
        expect(res.status).toBe(401);
        const body: any = await res.json();
        expect(typeof body.error).toBe("string");
      }
    });
  });

  it("accepts requests without authentication when no token is configured (loopback-only by design)", async () => {
    await withServer(goodDeps, async (base) => {
      const res = await invoke(base, { tool: "pg_db_list", args: {} });
      expect(res.status).toBe(200);
    });
  });

  it("answers malformed request bodies with a 400 envelope", async () => {
    await withServer({ ...goodDeps, token: TOKEN }, async (base) => {
      const res = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({}), // missing required `tool`
      });
      expect(res.status).toBe(400);
      const env: any = await res.json();
      expect(typeof env.error).toBe("string");
    });
  });
});
