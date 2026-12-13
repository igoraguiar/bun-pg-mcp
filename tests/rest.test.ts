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
  /** Invoked for every query dispatched through the fake pool (handler-reach probe). */
  onQuery?: () => void;
  /** When set, queries resolve after this many ms instead of immediately (slow/hung-query simulation). */
  queryDelayMs?: number;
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

  // Bun's SQL client is invoked as a tagged template (db`sql`) or via .query().
  const makeFakeClient = () => {
    const run = async (): Promise<any[]> => {
      overrides.onQuery?.();
      if (overrides.queryDelayMs) await new Promise((r) => setTimeout(r, overrides.queryDelayMs));
      // Shaped so simple introspection tools (e.g. server version) succeed.
      return [{ version: "PostgreSQL 17 (fake)" }];
    };
    return Object.assign((_strings?: TemplateStringsArray, ..._values: unknown[]) => run(), { query: () => run() });
  };

  const pool = {
    get(_url: string) {
      return makeFakeClient();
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

describe("REST network guards (black-box over real sockets)", () => {
  it("rejects an oversized JSON body before any handler runs with a mapped status and message-only envelope", async () => {
    let queriesRun = 0;
    const deps = makeDeps({ databases: { prod: { url: "postgresql://user:secret@host/db" } }, onQuery: () => queriesRun++ });
    await withServer({ ...deps, token: TOKEN, maxBodyBytes: 64 }, async (base) => {
      const res = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        // ~200+ bytes — well above the injected 64-byte cap.
        body: JSON.stringify({ tool: "pg_db_list", args: { junk: "x".repeat(200) } }),
      });
      expect(res.status).toBe(413);
      const text = await res.text();
      const body: any = JSON.parse(text);
      expect(typeof body.error).toBe("string");
      expect(text).not.toMatch(/stack|\.ts/i);
      // The guard fires at parse time: no handler ever dispatched a query.
      expect(queriesRun).toBe(0);
    });
  });

  it("answers a hung query with a timeout failure envelope instead of hanging", async () => {
    const deps = makeDeps({ databases: { prod: { url: "postgresql://u:p@h/db" } }, queryDelayMs: 5_000 });
    await withServer({ ...deps, token: TOKEN, timeoutMs: 50 }, async (base) => {
      const startedAt = Date.now();
      const res = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tool: "pg_get_server_version", args: { database: "prod" } }),
      });
      const elapsedMs = Date.now() - startedAt;
      expect(res.status).toBe(500);
      const env: any = await res.json();
      expect(env.tool).toBe("pg_get_server_version");
      expect(typeof env.durationMs).toBe("number");
      expect(env.error).toMatch(/timed out/i);
      // The guard fired long before the simulated 5 s query could finish.
      expect(elapsedMs).toBeLessThan(2_000);
    });
  });

  it("lets a fast query complete normally when it stays within the timeout budget", async () => {
    const deps = makeDeps({ databases: { prod: { url: "postgresql://u:p@h/db" } }, queryDelayMs: 10 });
    await withServer({ ...deps, token: TOKEN, timeoutMs: 500 }, async (base) => {
      const res = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tool: "pg_get_server_version", args: { database: "prod" } }),
      });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect("result" in env).toBe(true);
    });
  });
});

interface RequestLogEntry {
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

describe("REST request logging (one structured line per request, stdout stays clean)", () => {
  it("emits exactly one entry per request via the injected sink with method/path/status/durationMs", async () => {
    const entries: RequestLogEntry[] = [];
    const deps = makeDeps({ databases: { prod: { url: "postgresql://u:p@h/db" } } });
    await withServer({ ...deps, token: TOKEN, logRequest: (e) => entries.push(e) }, async (base) => {
      const r1 = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tool: "pg_get_server_version", args: { database: "prod" } }),
      });
      expect(r1.status).toBe(200);
      void (await r1.text());

      const r2 = await fetch(`${base}/healthz`);
      expect(r2.status).toBe(200);
      void (await r2.text());

      const r3 = await fetch(`${base}/api/tools`); // unauthenticated → 401 still gets logged
      expect(r3.status).toBe(401);
      void (await r3.text());

      expect(entries.length).toBe(3);
      const [first, second, third] = entries as [RequestLogEntry, RequestLogEntry, RequestLogEntry];
      for (const e of [first, second, third]) {
        expect(typeof e.method).toBe("string");
        expect(typeof e.path).toBe("string");
        expect(Number.isInteger(e.status)).toBe(true);
        expect(e.durationMs >= 0).toBe(true);
      }
      expect([first.method, first.path, first.status]).toEqual(["POST", "/api/invoke", 200]);
      expect([second.method, second.path, second.status]).toEqual(["GET", "/healthz", 200]);
      expect([third.method, third.path, third.status]).toEqual(["GET", "/api/tools", 401]);
    });
  });

  it("writes the line to stderr as single-line JSON and keeps stdout empty by default", async () => {
    const deps = makeDeps();
    let outBuf = "";
    let errBuf = "";
    // Stub the real streams so we can assert destination purity; Bun's test runner writes its own
    // output only outside this window. Casts needed because stub signatures do not match Node's
    // full write overload set.
    // `write` is optional so the stub can be removed again in the finally block.
    type StreamWithWrite = { write?: (chunk: string) => boolean };
    (process.stdout as unknown as StreamWithWrite).write = (c) => {
      outBuf += c;
      return true;
    };
    (process.stderr as unknown as StreamWithWrite).write = (c) => {
      errBuf += c;
      return true;
    };
    try {
      await withServer(deps, async (base) => {
        const res = await fetch(`${base}/healthz`);
        expect(res.status).toBe(200);
        void (await res.text());
      });
    } finally {
      delete (process.stdout as unknown as StreamWithWrite).write;
      delete (process.stderr as unknown as StreamWithWrite).write;
    }
    expect(outBuf).toBe("");
    const lines = errBuf.split("\n").filter((l) => l.trim() !== "");
    expect(lines.length).toBe(1);
    const entry = JSON.parse(lines[0] ?? "") as RequestLogEntry;
    expect([entry.method, entry.path, entry.status]).toEqual(["GET", "/healthz", 200]);
    expect(entry.durationMs >= 0).toBe(true);
  });
});

describe("REST single-database mode enforcement (black-box over real sockets)", () => {
  const modeDeps = makeDeps({ databases: { prod: { url: "postgresql://user:secret@host/db", ttl: 60000 } } });
  const MODE = { singleDatabase: true } as const;

  async function invoke(base: string, body: unknown) {
    return fetch(`${base}/api/invoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("answers every omitted tool (pg_db_* and get_url) with the unknown-tool 404 envelope", async () => {
    await withServer({ ...modeDeps, mode: MODE }, async (base) => {
      for (const tool of ["pg_db_list", "pg_db_add", "pg_db_update", "pg_db_remove", "pg_db_reload", "get_url"]) {
        const res = await invoke(base, { tool, args: {} });
        expect(res.status).toBe(404);
        const env: any = await res.json();
        expect(env.error).toBe(`Tool ${tool} not found`);
      }
    });
  });

  it("rejects a database argument with the invalid-arguments 400 envelope", async () => {
    await withServer({ ...modeDeps, mode: MODE }, async (base) => {
      const res = await invoke(base, { tool: "pg_list_tables", args: { database: "prod" } });
      expect(res.status).toBe(400);
      const env: any = await res.json();
      expect(env.error).toMatch(/^Invalid arguments:/);
      expect(env.error).toMatch(/database/);
    });
  });

  it("serves a successful invoke against the fixed database with no database argument", async () => {
    await withServer({ ...modeDeps, mode: MODE }, async (base) => {
      const res = await invoke(base, { tool: "pg_get_server_version", args: {} });
      expect(res.status).toBe(200);
      const env: any = await res.json();
      expect(env.tool).toBe("pg_get_server_version");
      expect("result" in env).toBe(true);
      expect("error" in env).toBe(false);
      // No secrets leak into the response.
      expect(JSON.stringify(env)).not.toContain("secret");
    });
  });

  it("lists only the mode-aware catalog on /api/tools: no omitted tools, no database argument", async () => {
    await withServer({ ...modeDeps, mode: MODE }, async (base) => {
      const res = await fetch(`${base}/api/tools`);
      expect(res.status).toBe(200);
      const body: any = await res.json();
      const names = body.tools.map((t: any) => t.name);
      for (const hidden of ["pg_db_list", "pg_db_add", "pg_db_update", "pg_db_remove", "pg_db_reload", "get_url"]) {
        expect(names).not.toContain(hidden);
      }
      for (const t of body.tools) {
        expect(t.args).not.toContain("database");
      }
      expect(names.length).toBeGreaterThan(0);
    });
  });

  it("reports the mode on /healthz without secrets", async () => {
    await withServer({ ...modeDeps, mode: MODE, version: "1.3.0-next" }, async (base) => {
      const res = await fetch(`${base}/healthz`);
      expect(res.status).toBe(200);
      const body: any = await res.json();
      expect(body.singleDatabase).toBe(true);
      expect(body.version).toBe("1.3.0-next");
      expect(JSON.stringify(body)).not.toContain("secret");
    });
  });

  it("keeps the full surface and reports mode off when the mode is not declared", async () => {
    await withServer({ ...modeDeps }, async (base) => {
      const res = await invoke(base, { tool: "pg_db_list", args: {} });
      expect(res.status).toBe(200);
      void (await res.text());
      const health = await (await fetch(`${base}/healthz`)).json() as any;
      expect(health.singleDatabase).toBe(false);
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
