import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { promises as fs } from "fs";
import { join } from "path";
import net from "net";
import { SQL, type Subprocess } from "bun";
import { startPostgresContainer } from "./_utils_/db-container";

/**
 * Real-signal graceful-shutdown proof against a live database (ticket 08 — the
 * end-to-end carry deferred from ticket 02).
 *
 * We spawn a REAL long-lived server process (`--mode rest`) pointed at a temp
 * config backed by a real PostgreSQL container, warm exactly one pooled DB
 * connection through the network seam, confirm that backend shows up as idle in
 * pg_stat_activity, then send SIGTERM and prove the process exits cleanly and
 * promptly AND that its idle backend(s) are actually gone on the server side.
 *
 * External-behavior-only: subprocess spawn + `pg_stat_activity` introspection.
 * The shutdown mechanism itself is covered by tests/bootstrap.test.ts; this is
 * the only piece proven via an observable artifact.
 */

const TOKEN = "shutdown-integration-bearer-token";
const EXIT_TIMEOUT_MS = 10_000; // bounded window for clean exit after signal
const READY_TIMEOUT_MS = 30_000; // bounded window to wait for the spawned server

let cleanup: () => Promise<void>;
let liveUri: string;
const repoRoot = join(import.meta.dir, "..");

beforeAll(async () => {
  const c = await startPostgresContainer();
  cleanup = c.cleanup;
  liveUri = c.connectionString;
}, 120_000);

afterAll(async () => {
  if (cleanup) await cleanup();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Ask the OS for a free localhost port so we never collide with a running server. */
function freePort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolvePromise(p));
    });
  });
}

async function writeTempConfig(url: string): Promise<string> {
  const dir = await fs.mkdtemp("/tmp/pg-mcp-shutdown-int-");
  const path = join(dir, "config.json");
  await fs.writeFile(path, JSON.stringify({ databases: { prod: { url } }, autoReload: false }), "utf8");
  return path;
}

/** Idle backends on our own database via a throwaway connection (closed before return). */
async function idlePids(uri: string): Promise<number[]> {
  const db = new SQL(uri);
  try {
    const rows: Array<{ pid: number }> = await db`
      SELECT pid FROM pg_stat_activity WHERE state = 'idle' AND datname = current_database()
    `;
    return rows.map((r) => r.pid);
  } finally {
    await db.end();
  }
}

/** All live backends for our own database (any state), as a set of pids. */
async function allBackendsForDb(uri: string): Promise<Set<number>> {
  const db = new SQL(uri);
  try {
    const rows: Array<{ pid: number }> = await db`
      SELECT pid FROM pg_stat_activity WHERE datname = current_database()
    `;
    return new Set(rows.map((r) => r.pid));
  } finally {
    await db.end();
  }
}

/** Poll /healthz until the spawned server answers (bounded). */
async function waitForReady(base: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.status === 200) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("spawned REST server did not become ready in time");
    await Bun.sleep(150);
  }
}

// ---------------------------------------------------------------------------
// Proof
// ---------------------------------------------------------------------------
describe("REST graceful shutdown against a live database", () => {
  it("closes pooled DB connections on SIGTERM and exits cleanly with no lingering idle backends", async () => {
    const port = await freePort();
    const cfgPath = await writeTempConfig(liveUri);
    const base = `http://127.0.0.1:${port}`;
    let child: Subprocess | null = null;

    try {
      child = Bun.spawn(["bun", "run", join(repoRoot, "src/index.ts"), "--mode", "rest", "--rest-port", String(port), "--api-token", TOKEN], {
        cwd: repoRoot,
        env: { ...process.env, PG_MCP_CONFIG_PATH: cfgPath },
        stdout: "ignore",
        stderr: "ignore",
      });

      await waitForReady(base);

      // Warm exactly one pooled connection through the network seam (single-db
      // resolution -> the sole configured db). This leaves an idle backend open.
      const warm = await fetch(`${base}/api/invoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tool: "pg_get_server_version", args: {} }),
      });
      expect(warm.status).toBe(200);
      const warmEnv: any = await warm.json();
      expect(String(warmEnv.result ?? "")).toContain("PostgreSQL");

      // Settle so pg_stat_activity registers the pooled connection as idle.
      await Bun.sleep(300);
      const idleBefore = await idlePids(liveUri);
      if (idleBefore.length < 1) throw new Error("expected at least one idle backend opened by the server before shutdown");

      // Send SIGTERM and assert a clean exit within a bounded window (no hang).
      child.kill("SIGTERM");
      const exitedInTime = await new Promise<boolean>((resolvePromise) => {
        const t = setTimeout(() => resolvePromise(false), EXIT_TIMEOUT_MS);
        void child!.exited.then((code) => {
          clearTimeout(t);
          if (code === 0) resolvePromise(true);
        }).catch(() => {
          clearTimeout(t);
          resolvePromise(false);
        });
      });
      expect(exitedInTime).toBe(true);
      const code = await child.exited;
      expect(code).toBe(0);

      // After exit, the previously-idle backend(s) must be gone on the server side.
      await Bun.sleep(400);
      const remaining = await allBackendsForDb(liveUri);
      const lingering = idleBefore.filter((pid) => remaining.has(pid));
      expect(lingering).toEqual([]);
    } finally {
      // Defensive cleanup: never leak the child or its connections on failure.
      if (child && !(await isExited(child))) {
        try {
          child.kill();
          await child.exited.catch(() => {});
        } catch {
          /* already handled */
        }
      }
      void fs.unlink(cfgPath).catch(() => {});
    }
  }, 90_000);
});

async function isExited(proc: Subprocess): Promise<boolean> {
  try {
    await proc.exited;
    return true;
  } catch {
    return false;
  }
}
