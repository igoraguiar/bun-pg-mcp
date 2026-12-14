import { describe, it, expect } from "bun:test";
import {
  resolvePool,
  stripPoolQueryParams,
  validatePoolConfiguration,
} from "../src/pool-config";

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


describe("resolvePool — connection URL pool parameters", () => {
  const base = "postgresql://user:secret@localhost:5432/db";

  it.each([
    ["max=4", "max", 4],
    ["idle_timeout=15", "idleTimeout", 15],
    ["connection_timeout=5", "connectionTimeout", 5],
    ["connect_timeout=5", "connectionTimeout", 5],
    ["max_lifetime=3600", "maxLifetime", 3600],
  ] as const)(
    "reads %s from the URL and reports url as source",
    (query, key, expected) => {
      const resolved = resolvePool({ url: `${base}?${query}` });

      expect(resolved.options[key]).toBe(expected);
      expect(resolved.sources[key]).toBe("url");
    },
  );

  it("reads prepare from the URL as a boolean", () => {
    const resolved = resolvePool({ url: `${base}?prepare=false` });

    expect(resolved.options.prepare).toBe(false);
    expect(resolved.sources.prepare).toBe("url");
  });

  it("lets a URL parameter override the environment default", () => {
    const resolved = resolvePool(
      { url: `${base}?max=4` },
      { env: { PG_MCP_POOL_MAX: "8" } },
    );

    expect(resolved.options.max).toBe(4);
    expect(resolved.sources.max).toBe("url");
  });

  it("lets config override the same option in the URL", () => {
    const resolved = resolvePool({
      url: `${base}?max=4`,
      pool: { max: 2 },
    });

    expect(resolved.options.max).toBe(2);
    expect(resolved.sources.max).toBe("config");
  });

  it("resolves config > URL > env > default independently per field", () => {
    const resolved = resolvePool(
      { url: `${base}?idle_timeout=20&max=6`, pool: { max: 2 } },
      { env: { PG_MCP_POOL_IDLE_TIMEOUT: "10", PG_MCP_POOL_PREPARE: "false" } },
    );

    expect(resolved.options).toEqual({
      max: 2,
      idleTimeout: 20,
      connectionTimeout: 30,
      maxLifetime: 0,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "config",
      idleTimeout: "url",
      connectionTimeout: "default",
      maxLifetime: "default",
      prepare: "env",
    });
  });

  it.each([
    ["idleTimeout=20", "idle_timeout", "seconds"],
    ["connectionTimeout=5", "connection_timeout", "seconds"],
    ["connectTimeout=5", "connect_timeout", "seconds"],
    ["maxLifetime=60", "max_lifetime", "seconds"],
    ["idle_timout=20", "idle_timeout", "seconds"],
    ["maxConnections=4", "max", "integer"],
    ["prepared=false", "prepare", "boolean"],
  ] as const)(
    "rejects near-miss URL key %s naming the correct spelling %s",
    (query, correctSpelling, unitHint) => {
      expect(() => resolvePool({ url: `${base}?${query}` })).toThrow(
        new RegExp(`${correctSpelling}.*${unitHint}|${unitHint}.*${correctSpelling}`),
      );
    },
  );

  it("near-miss errors identify the connection URL as the source and never print credentials", () => {
    expect(() => resolvePool({ url: `${base}?idleTimeout=20` })).toThrow(
      /connection URL/,
    );
    try {
      resolvePool({ url: `${base}?idleTimeout=20` });
      throw new Error("expected near-miss to throw");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain("secret");
      expect(message).not.toContain(base);
    }
  });

  it.each([
    ["max=abc", "max"],
    ["max=0", "max"],
    ["max=-1", "max"],
    ["max=2.5", "max"],
    ["idle_timeout=abc", "idle_timeout"],
    ["idle_timeout=-1", "idle_timeout"],
    ["connection_timeout=abc", "connection_timeout"],
    ["connection_timeout=-1", "connection_timeout"],
    ["max_lifetime=abc", "max_lifetime"],
    ["max_lifetime=-1", "max_lifetime"],
    ["prepare=maybe", "prepare"],
  ] as const)(
    "rejects malformed URL value %s naming the key, URL source and value",
    (query, key) => {
      try {
        resolvePool({ url: `${base}?${query}` });
        throw new Error("expected malformed URL value to throw");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        expect(message).toContain(key);
        expect(message).toContain("connection URL");
      }
    },
  );

  it("rejects malformed URL values even when a config value overrides the same option", () => {
    expect(() =>
      resolvePool({ url: `${base}?max=abc`, pool: { max: 2 } }),
    ).toThrow(/max/);
  });

  it("leaves non-pool query keys exactly as written", () => {
    const url = `${base}?application_name=api&search_path=app&max=4&statement_timeout=5000`;
    const stripped = stripPoolQueryParams(url);

    expect(stripped).toBe(
      `${base}?application_name=api&search_path=app&statement_timeout=5000`,
    );
  });

  it("preserves raw encoding and order of unrelated query keys", () => {
    const url = `${base}?options=-c%20search_path%3Dapp&application_name=a+b&max_lifetime=60`;
    expect(stripPoolQueryParams(url)).toBe(
      `${base}?options=-c%20search_path%3Dapp&application_name=a+b`,
    );
  });

  it("returns a URL without a query unchanged", () => {
    expect(stripPoolQueryParams(base)).toBe(base);
  });
});


describe("resolvePool — CLI pool flags", () => {
  it.each([
    ["max", "4", 4],
    ["idleTimeout", "15", 15],
    ["connectionTimeout", "5", 5],
    ["maxLifetime", "3600", 3600],
  ] as const)(
    "uses %s from the CLI and reports cli as its source",
    (key, raw, expected) => {
      const resolved = resolvePool({}, { cli: { [key]: raw } });

      expect(resolved.options[key]).toBe(expected);
      expect(resolved.sources[key]).toBe("cli");
    },
  );

  it("uses prepare from the CLI as a boolean", () => {
    const resolved = resolvePool({}, { cli: { prepare: "false" } });

    expect(resolved.options.prepare).toBe(false);
    expect(resolved.sources.prepare).toBe("cli");
  });

  it.each([
    [
      "max",
      "4",
      {
        entry: { url: "postgresql://u:p@host/db?max=3", pool: { max: 2 } },
        env: { PG_MCP_POOL_MAX: "1" },
      },
    ],
    [
      "idleTimeout",
      "4",
      {
        entry: {
          url: "postgresql://u:p@host/db?idle_timeout=3",
          pool: { idleTimeout: 2 },
        },
        env: { PG_MCP_POOL_IDLE_TIMEOUT: "1" },
      },
    ],
    [
      "connectionTimeout",
      "4",
      {
        entry: {
          url: "postgresql://u:p@host/db?connection_timeout=3",
          pool: { connectionTimeout: 2 },
        },
        env: { PG_MCP_POOL_CONNECTION_TIMEOUT: "1" },
      },
    ],
    [
      "maxLifetime",
      "4",
      {
        entry: {
          url: "postgresql://u:p@host/db?max_lifetime=3",
          pool: { maxLifetime: 2 },
        },
        env: { PG_MCP_POOL_MAX_LIFETIME: "1" },
      },
    ],
    [
      "prepare",
      "false",
      {
        entry: {
          url: "postgresql://u:p@host/db?prepare=true",
          pool: { prepare: true },
        },
        env: { PG_MCP_POOL_PREPARE: "true" },
      },
    ],
  ] as const)(
    "flag %s beats config, URL and environment for its option",
    (key, raw, sources) => {
      const resolved = resolvePool(sources.entry, {
        env: sources.env,
        cli: { [key]: raw },
      });

      expect(resolved.options[key]).toBe(key === "prepare" ? false : 4);
      expect(resolved.sources[key]).toBe("cli");
    },
  );

  it("resolves the full chain per field, CLI at the top", () => {
    const resolved = resolvePool(
      {
        url: "postgresql://u:p@host/db?idle_timeout=20&max_lifetime=900",
        pool: { max: 2 },
      },
      {
        env: {
          PG_MCP_POOL_IDLE_TIMEOUT: "10",
          PG_MCP_POOL_PREPARE: "false",
        },
        cli: { max: "6", idleTimeout: "30" },
      },
    );

    expect(resolved.options).toEqual({
      max: 6,
      idleTimeout: 30,
      connectionTimeout: 30,
      maxLifetime: 900,
      prepare: false,
    });
    expect(resolved.sources).toEqual({
      max: "cli",
      idleTimeout: "cli",
      connectionTimeout: "default",
      maxLifetime: "url",
      prepare: "env",
    });
  });

  it.each([
    ["max", "abc", "--pool-max"],
    ["max", "0", "--pool-max"],
    ["idleTimeout", "abc", "--pool-idle-timeout"],
    ["idleTimeout", "-1", "--pool-idle-timeout"],
    ["connectionTimeout", "abc", "--pool-connection-timeout"],
    ["connectionTimeout", "-1", "--pool-connection-timeout"],
    ["maxLifetime", "abc", "--pool-max-lifetime"],
    ["maxLifetime", "-1", "--pool-max-lifetime"],
    ["prepare", "maybe", "--pool-prepare"],
  ] as const)(
    "rejects malformed CLI %s=%j naming the flag %s",
    (key, raw, flag) => {
      expect(() => resolvePool({}, { cli: { [key]: raw } })).toThrow(flag);
    },
  );

  it("rejects malformed CLI values even when a config value overrides them", () => {
    expect(() =>
      resolvePool({ pool: { max: 2 } }, { cli: { max: "abc" } }),
    ).toThrow(/--pool-max/);
  });
});


describe("resolvePool — config file validation", () => {
  it.each([
    ["max", 0],
    ["max", -1],
    ["max", 1.5],
    ["max", Number.NaN],
    ["max", Number.POSITIVE_INFINITY],
    ["max", "4"],
    ["idleTimeout", -1],
    ["idleTimeout", Number.NaN],
    ["idleTimeout", Number.POSITIVE_INFINITY],
    ["idleTimeout", "5"],
    ["connectionTimeout", -1],
    ["connectionTimeout", Number.NaN],
    ["connectionTimeout", "5"],
    ["maxLifetime", -1],
    ["maxLifetime", Number.NaN],
    ["maxLifetime", "5"],
    ["prepare", "false"],
    ["prepare", 0],
  ] as const)(
    "rejects invalid config %s=%p naming the option and config file",
    (key, value) => {
      expect(() =>
        resolvePool({ pool: { [key]: value } as never }),
      ).toThrow(
        new RegExp(`"${key}".*config file|config file.*"${key}"`),
      );
    },
  );
});

describe("validatePoolConfiguration — duplicate URLs", () => {
  const url = "postgresql://u:p@localhost:5432/shared";

  it("accepts two entries sharing a URL with identical resolved pool settings", () => {
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            a: { url, pool: { max: 2, prepare: false } },
            b: { url, pool: { max: 2, prepare: false } },
          },
        },
        { env: {} },
      ),
    ).not.toThrow();
  });

  it("accepts aliases that resolve to the same settings from different sources", () => {
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            a: { url, pool: { max: 2 } },
            b: { url },
          },
        },
        { env: { PG_MCP_POOL_MAX: "2" } },
      ),
    ).not.toThrow();
  });

  it("allows different URLs to have different pool settings", () => {
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            a: { url, pool: { max: 2 } },
            b: {
              url: "postgresql://u:p@localhost:5432/other",
              pool: { max: 4 },
            },
          },
        },
        { env: {} },
      ),
    ).not.toThrow();
  });

  it("rejects two entries sharing a URL with conflicting options, naming both entries and the option", () => {
    try {
      validatePoolConfiguration(
        {
          databases: {
            primary: { url, pool: { max: 2 } },
            replica: { url, pool: { max: 4 } },
          },
        },
        { env: {} },
      );
      throw new Error("expected duplicate URL conflict to throw");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain("primary");
      expect(message).toContain("replica");
      expect(message).toContain("max");
    }
  });

  it("rejects conflicts between an environment default and one entry's config value", () => {
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            tuned: { url, pool: { max: 2 } },
            inherited: { url },
          },
        },
        { env: { PG_MCP_POOL_MAX: "4" } },
      ),
    ).toThrow(/tuned.*inherited|inherited.*tuned/);
  });

  it("rejects conflicts on any option, including boolean prepare", () => {
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            a: { url, pool: { prepare: true } },
            b: { url, pool: { prepare: false } },
          },
        },
        { env: {} },
      ),
    ).toThrow(/prepare/);
  });

  it("rejects conflicts arising from URL parameters vs config on a shared URL", () => {
    // Both entries carry the exact same URL; one overrides via config, the
    // other inherits the URL value.
    const sharedWithParam = `${url}?idle_timeout=30`;
    expect(() =>
      validatePoolConfiguration(
        {
          databases: {
            a: { url: sharedWithParam, pool: { idleTimeout: 10 } },
            b: { url: sharedWithParam },
          },
        },
        { env: {} },
      ),
    ).toThrow(/idleTimeout/);
  });
});
