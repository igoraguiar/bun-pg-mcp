import { describe, it, expect } from "bun:test";
import { buildCore, installGracefulShutdown } from "../src/bootstrap.js";
import { ConfigManager } from "../src/config.js";
import { SqlPool } from "../src/sql-pool.js";

describe("buildCore", () => {
  it("returns a wired config manager and pool pair", () => {
    const core = buildCore();
    expect(core.configManager).toBeInstanceOf(ConfigManager);
    expect(core.pool).toBeInstanceOf(SqlPool);
  });

  it("gives independent pools to independent cores", () => {
    const a = buildCore();
    const b = buildCore();
    expect(a.pool).not.toBe(b.pool);
    expect(a.configManager).not.toBe(b.configManager);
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
