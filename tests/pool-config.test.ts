import { describe, it, expect } from "bun:test";
import { resolvePool } from "../src/pool-config";

/**
 * The pure resolver is the feature's primary seam (spec, Testing Decisions):
 * precedence, parsing and error wording are asserted here, with no database,
 * filesystem or network involved — the same shape as the mode resolver's tests.
 */
describe("resolvePool — maximum connections", () => {
  it("uses a configured maximum instead of the default", () => {
    const resolved = resolvePool({ pool: { max: 4 } });

    expect(resolved.options.max).toBe(4);
  });

  it("reports the config as the source of a configured maximum", () => {
    const resolved = resolvePool({ pool: { max: 4 } });

    expect(resolved.sources.max).toBe("config");
  });

  it("falls back to Bun's documented default maximum of ten", () => {
    const resolved = resolvePool({});

    // The literal comes from Bun's published default, not from the module.
    expect(resolved.options.max).toBe(10);
  });

  it("reports the default as the source when nothing is configured", () => {
    const resolved = resolvePool({});

    expect(resolved.sources.max).toBe("default");
  });

  it("falls back when no database entry is supplied at all", () => {
    expect(resolvePool(undefined)).toEqual({
      options: {
        max: 10,
        idleTimeout: 0,
        connectionTimeout: 30,
        maxLifetime: 0,
        prepare: true,
      },
      sources: {
        max: "default",
        idleTimeout: "default",
        connectionTimeout: "default",
        maxLifetime: "default",
        prepare: "default",
      },
    });
  });

  it("resolves the same maximum for two entries declaring it", () => {
    const a = resolvePool({ pool: { max: 2 } });
    const b = resolvePool({ pool: { max: 2 } });

    expect(a).toEqual(b);
  });
});

describe("resolvePool — remaining pool options", () => {
  it.each([
    ["idleTimeout", 30],
    ["connectionTimeout", 5],
    ["maxLifetime", 3600],
  ] as const)(
    "uses a configured %s and reports config as its source",
    (key, configured) => {
      const resolved = resolvePool({ pool: { [key]: configured } });

      expect(resolved.options[key]).toBe(configured);
      expect(resolved.sources[key]).toBe("config");
    },
  );

  it.each([
    ["idleTimeout", 0],
    ["connectionTimeout", 30],
    ["maxLifetime", 0],
  ] as const)(
    "falls back to Bun's documented default %s of %i",
    (key, defaultValue) => {
      const resolved = resolvePool({});

      expect(resolved.options[key]).toBe(defaultValue);
      expect(resolved.sources[key]).toBe("default");
    },
  );

  it("uses a configured prepare value of false without treating it as absent", () => {
    const resolved = resolvePool({ pool: { prepare: false } });

    expect(resolved.options.prepare).toBe(false);
    expect(resolved.sources.prepare).toBe("config");
  });

  it("falls back to Bun's documented default prepare of true", () => {
    const resolved = resolvePool({});

    expect(resolved.options.prepare).toBe(true);
    expect(resolved.sources.prepare).toBe("default");
  });
});

describe("resolvePool — per-field fallback", () => {
  it("setting only max leaves the other four options on their defaults", () => {
    const resolved = resolvePool({ pool: { max: 4 } });

    expect(resolved.options).toEqual({
      max: 4,
      idleTimeout: 0,
      connectionTimeout: 30,
      maxLifetime: 0,
      prepare: true,
    });
    expect(resolved.sources).toEqual({
      max: "config",
      idleTimeout: "default",
      connectionTimeout: "default",
      maxLifetime: "default",
      prepare: "default",
    });
  });

  it("setting only a timeout leaves max and its siblings on their defaults", () => {
    const resolved = resolvePool({ pool: { idleTimeout: 15 } });

    expect(resolved.options).toEqual({
      max: 10,
      idleTimeout: 15,
      connectionTimeout: 30,
      maxLifetime: 0,
      prepare: true,
    });
    expect(resolved.sources).toEqual({
      max: "default",
      idleTimeout: "config",
      connectionTimeout: "default",
      maxLifetime: "default",
      prepare: "default",
    });
  });

  it("a partial block never cancels a sibling option", () => {
    const resolved = resolvePool({
      pool: { max: 6, connectionTimeout: 10, prepare: false },
    });

    expect(resolved.options).toEqual({
      max: 6,
      idleTimeout: 0,
      connectionTimeout: 10,
      maxLifetime: 0,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "config",
      idleTimeout: "default",
      connectionTimeout: "config",
      maxLifetime: "default",
      prepare: "config",
    });
  });

  it("resolves all five options when all are configured", () => {
    const resolved = resolvePool({
      pool: {
        max: 2,
        idleTimeout: 600,
        connectionTimeout: 5,
        maxLifetime: 3600,
        prepare: false,
      },
    });

    expect(resolved.options).toEqual({
      max: 2,
      idleTimeout: 600,
      connectionTimeout: 5,
      maxLifetime: 3600,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "config",
      idleTimeout: "config",
      connectionTimeout: "config",
      maxLifetime: "config",
      prepare: "config",
    });
  });
});

describe("resolvePool — environment-variable defaults", () => {
  const envFor = (overrides: Record<string, string> = {}) => overrides;

  it("supplies all five options from the environment and reports env as source", () => {
    const resolved = resolvePool({}, {
      env: envFor({
        PG_MCP_POOL_MAX: "4",
        PG_MCP_POOL_IDLE_TIMEOUT: "15",
        PG_MCP_POOL_CONNECTION_TIMEOUT: "5",
        PG_MCP_POOL_MAX_LIFETIME: "3600",
        PG_MCP_POOL_PREPARE: "false",
      }),
    });

    expect(resolved.options).toEqual({
      max: 4,
      idleTimeout: 15,
      connectionTimeout: 5,
      maxLifetime: 3600,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "env",
      idleTimeout: "env",
      connectionTimeout: "env",
      maxLifetime: "env",
      prepare: "env",
    });
  });

  it.each([
    ["PG_MCP_POOL_MAX", "max", "6"],
    ["PG_MCP_POOL_IDLE_TIMEOUT", "idleTimeout", "20"],
    ["PG_MCP_POOL_CONNECTION_TIMEOUT", "connectionTimeout", "12"],
    ["PG_MCP_POOL_MAX_LIFETIME", "maxLifetime", "900"],
  ] as const)(
    "supplies %s alone as the default for %s",
    (envVar, key, raw) => {
      const resolved = resolvePool({}, { env: { [envVar]: raw } });

      expect(resolved.options[key]).toBe(Number(raw));
      expect(resolved.sources[key]).toBe("env");
    },
  );

  it.each([
    ["true", true],
    ["1", true],
    ["false", false],
    ["0", false],
  ] as const)(
    "accepts unambiguous boolean spelling %s for PG_MCP_POOL_PREPARE",
    (raw, expected) => {
      const resolved = resolvePool({}, { env: { PG_MCP_POOL_PREPARE: raw } });

      expect(resolved.options.prepare).toBe(expected);
      expect(resolved.sources.prepare).toBe("env");
    },
  );

  it.each([
    ["PG_MCP_POOL_MAX", "max", "8", 2],
    ["PG_MCP_POOL_IDLE_TIMEOUT", "idleTimeout", "60", 15],
    ["PG_MCP_POOL_CONNECTION_TIMEOUT", "connectionTimeout", "60", 5],
    ["PG_MCP_POOL_MAX_LIFETIME", "maxLifetime", "900", 120],
  ] as const)(
    "lets config %s override environment %s per option",
    (envVar, key, envRaw, configured) => {
      const resolved = resolvePool(
        { pool: { [key]: configured } },
        { env: { [envVar]: envRaw } },
      );

      expect(resolved.options[key]).toBe(configured);
      expect(resolved.sources[key]).toBe("config");
    },
  );

  it("lets a config prepare value override the environment prepare value", () => {
    const resolved = resolvePool(
      { pool: { prepare: true } },
      { env: { PG_MCP_POOL_PREPARE: "false" } },
    );

    expect(resolved.options.prepare).toBe(true);
    expect(resolved.sources.prepare).toBe("config");
  });

  it("lets a config value override the environment for the same option", () => {
    const resolved = resolvePool(
      { pool: { max: 2 } },
      { env: { PG_MCP_POOL_MAX: "8" } },
    );

    expect(resolved.options.max).toBe(2);
    expect(resolved.sources.max).toBe("config");
  });

  it("lets config override env per field without suppressing sibling env values", () => {
    const resolved = resolvePool(
      { pool: { max: 2 } },
      {
        env: {
          PG_MCP_POOL_MAX: "8",
          PG_MCP_POOL_IDLE_TIMEOUT: "30",
          PG_MCP_POOL_PREPARE: "false",
        },
      },
    );

    expect(resolved.options).toEqual({
      max: 2,
      idleTimeout: 30,
      connectionTimeout: 30,
      maxLifetime: 0,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "config",
      idleTimeout: "env",
      connectionTimeout: "default",
      maxLifetime: "default",
      prepare: "env",
    });
  });

  it("falls back to Bun's defaults for options neither configured nor in the environment", () => {
    const resolved = resolvePool(
      { pool: { max: 3 } },
      { env: { PG_MCP_POOL_IDLE_TIMEOUT: "5" } },
    );

    expect(resolved.options.connectionTimeout).toBe(30);
    expect(resolved.options.maxLifetime).toBe(0);
    expect(resolved.options.prepare).toBe(true);
    expect(resolved.sources.connectionTimeout).toBe("default");
    expect(resolved.sources.maxLifetime).toBe("default");
    expect(resolved.sources.prepare).toBe("default");
  });

  it.each([
    ["PG_MCP_POOL_MAX", "abc"],
    ["PG_MCP_POOL_MAX", "0"],
    ["PG_MCP_POOL_MAX", "-2"],
    ["PG_MCP_POOL_MAX", "2.5"],
    ["PG_MCP_POOL_MAX", ""],
    ["PG_MCP_POOL_IDLE_TIMEOUT", "abc"],
    ["PG_MCP_POOL_IDLE_TIMEOUT", "-1"],
    ["PG_MCP_POOL_IDLE_TIMEOUT", ""],
    ["PG_MCP_POOL_IDLE_TIMEOUT", "Infinity"],
    ["PG_MCP_POOL_CONNECTION_TIMEOUT", "abc"],
    ["PG_MCP_POOL_CONNECTION_TIMEOUT", "-1"],
    ["PG_MCP_POOL_CONNECTION_TIMEOUT", ""],
    ["PG_MCP_POOL_MAX_LIFETIME", "abc"],
    ["PG_MCP_POOL_MAX_LIFETIME", "-1"],
    ["PG_MCP_POOL_MAX_LIFETIME", ""],
    ["PG_MCP_POOL_PREPARE", "maybe"],
    ["PG_MCP_POOL_PREPARE", ""],
    ["PG_MCP_POOL_PREPARE", "yes"],
  ] as const)(
    "rejects malformed %s=%j naming the variable",
    (envVar, raw) => {
      expect(() =>
        resolvePool({}, { env: { [envVar]: raw } }),
      ).toThrow(envVar);
    },
  );

  it("rejects a malformed environment value even when a config value overrides it", () => {
    expect(() =>
      resolvePool(
        { pool: { max: 2 } },
        { env: { PG_MCP_POOL_MAX: "nonsense" } },
      ),
    ).toThrow(/PG_MCP_POOL_MAX/);
  });
});
