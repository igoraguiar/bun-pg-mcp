import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { ConfigManager } from "../src/config";
import type { Config, DbEntry } from "../src/config";
import { promises as fs } from "fs";
import { join } from "path";

// Store original CONFIG_PATH and process.env
const ORIGINAL_CONFIG_PATH = process.env.PG_MCP_CONFIG_PATH;
const ORIGINAL_POSTGRES_URL = process.env.POSTGRES_URL;

// Test config path
let TEST_CONFIG_PATH: string;
let configManager: ConfigManager;

describe("config.ts", () => {
  beforeEach(async () => {
    // Create a temporary directory for test config files
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-test-");
    TEST_CONFIG_PATH = join(tempDir, "config.json");

    // Set the test config path
    process.env.PG_MCP_CONFIG_PATH = TEST_CONFIG_PATH;

    // Create a new ConfigManager instance for each test
    configManager = new ConfigManager(TEST_CONFIG_PATH);
  });

  afterEach(async () => {
    // Restore original CONFIG_PATH
    if (ORIGINAL_CONFIG_PATH !== undefined) {
      process.env.PG_MCP_CONFIG_PATH = ORIGINAL_CONFIG_PATH;
    } else {
      delete process.env.PG_MCP_CONFIG_PATH;
    }

    // Restore original POSTGRES_URL
    if (ORIGINAL_POSTGRES_URL !== undefined) {
      process.env.POSTGRES_URL = ORIGINAL_POSTGRES_URL;
    } else {
      delete process.env.POSTGRES_URL;
    }

    // Clean up test config file
    try {
      await fs.unlink(TEST_CONFIG_PATH);
      await fs.rmdir(TEST_CONFIG_PATH.split("/").slice(0, -1).join("/"));
    } catch (err) {
      // Ignore errors if file doesn't exist
    }
  });

  describe("loadConfig", () => {
    it("should create default config when file doesn't exist and POSTGRES_URL is set", async () => {
      process.env.POSTGRES_URL = "postgresql://user:pass@localhost:5432/testdb";

      const config = await configManager.loadConfig();

      expect(config).not.toBeNull();
      expect(config!.databases).toHaveProperty("default");
      expect(config!.databases.default!.url).toBe(
        "postgresql://user:pass@localhost:5432/testdb"
      );
      expect(config!.databases.default!.ttl).toBe(60000);
      expect(config!.autoReload).toBe(true);
    });

    it("should return config with empty databases when file doesn't exist and POSTGRES_URL is not set", async () => {
      delete process.env.POSTGRES_URL;

      const config = await configManager.loadConfig();

      expect(config).not.toBeNull();
      expect(config!.databases).toEqual({});
      expect(config!.autoReload).toBe(true);
    });

    it("should load existing valid config", async () => {
      const testConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: false,
      };

      await configManager.saveConfig(testConfig);

      const loadedConfig = await configManager.loadConfig();

      expect(loadedConfig).toEqual(testConfig);
    });

    it("should throw error for invalid config format", async () => {
      // Create an invalid config file
      await fs.writeFile(TEST_CONFIG_PATH, '{"invalid": "json"', "utf8");

      await expect(configManager.loadConfig()).rejects.toThrow(
        "Failed to load config"
      );
    });

    it("should load a config declaring single-database mode", async () => {
      const testConfig: Config = {
        databases: {
          default: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 60000,
          },
        },
        autoReload: false,
        singleDatabase: true,
      };

      await configManager.saveConfig(testConfig);

      const loadedConfig = await configManager.loadConfig();

      expect(loadedConfig?.singleDatabase).toBe(true);
    });

    it("should reject a non-boolean singleDatabase value", async () => {
      await fs.writeFile(
        TEST_CONFIG_PATH,
        JSON.stringify({
          databases: {},
          autoReload: false,
          singleDatabase: "yes",
        }),
        "utf8"
      );

      await expect(configManager.loadConfig()).rejects.toThrow(
        "Invalid config"
      );
    });

    it("should set defaultDatabase when bootstrapping from POSTGRES_URL", async () => {
      process.env.POSTGRES_URL = "postgresql://user:pass@localhost:5432/testdb";

      const config = await configManager.loadConfig();

      expect(config?.defaultDatabase).toBe("default");
      expect(config?.databases.default?.url).toBe(
        "postgresql://user:pass@localhost:5432/testdb"
      );
    });

    it("should return an in-memory fixed config in place of the file", async () => {
      // A different config lives on disk...
      await configManager.saveConfig({
        databases: {
          filedb: { url: "postgresql://u:***@localhost:5432/filedb", ttl: 60000 },
        },
        autoReload: false,
      });

      // ...but a ConfigManager carrying a fixed config must return that one,
      // and resolve getConfig through it, never touching the file.
      const fixedConfig: Config = {
        databases: {
          default: { url: "postgresql://u:***@localhost:5432/fixeddb", ttl: 60000 },
        },
        autoReload: false,
        defaultDatabase: "default",
      };
      const fixedManager = new ConfigManager(TEST_CONFIG_PATH, fixedConfig);

      const loaded = await fixedManager.loadConfig();
      expect(loaded).toEqual(fixedConfig);

      const db = await fixedManager.getConfig("default");
      expect(db.url).toBe("postgresql://u:***@localhost:5432/fixeddb");
    });
  });

  describe("saveConfig", () => {
    it("should save valid config to file", async () => {
      const config: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };

      await configManager.saveConfig(config);

      const savedData = await fs.readFile(TEST_CONFIG_PATH, "utf8");
      const savedConfig = JSON.parse(savedData);

      expect(savedConfig).toEqual(config);
    });

    it("should throw error for invalid config", async () => {
      const invalidConfig = {
        databases: {
          testdb: {
            url: "not-a-valid-url",
            ttl: -1, // Invalid: negative TTL
          },
        },
        autoReload: true,
      };

      // @ts-ignore - intentionally passing invalid config
      await expect(configManager.saveConfig(invalidConfig)).rejects.toThrow(
        "Invalid config"
      );
    });

    it("should create directory structure if it doesn't exist", async () => {
      // Create a new ConfigManager with the nested path
      const nestedPath = TEST_CONFIG_PATH.replace(
        "config.json",
        "nested/deep/config.json"
      );
      const nestedConfigManager = new ConfigManager(nestedPath);

      const config: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };

      await nestedConfigManager.saveConfig(config);

      const savedData = await fs.readFile(nestedPath, "utf8");
      const savedConfig = JSON.parse(savedData);

      expect(savedConfig).toEqual(config);
    });
  });

  describe("addDatabase", () => {
    it("should add new database to config", async () => {
      // Start with empty config
      const initialConfig: Config = {
        databases: {},
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const dbConfig: DbEntry = {
        url: "postgresql://user:pass@localhost:5432/testdb",
        ttl: 30000,
      };

      await configManager.addDatabase("testdb", dbConfig);

      const config = await configManager.loadConfig();
      expect(config!.databases).toHaveProperty("testdb");
      expect(config!.databases.testdb).toEqual(dbConfig);
    });

    it("should throw error if database name already exists", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const dbConfig: DbEntry = {
        url: "postgresql://user:pass@localhost:5432/anotherdb",
        ttl: 40000,
      };

      await expect(
        configManager.addDatabase("testdb", dbConfig)
      ).rejects.toThrow("Database name 'testdb' already exists");
    });

    it("should throw error for invalid database config", async () => {
      const initialConfig: Config = {
        databases: {},
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const invalidDbConfig = {
        url: "not-a-valid-url",
        ttl: -1, // Invalid: negative TTL
      };

      // @ts-ignore - intentionally passing invalid config
      await expect(
        configManager.addDatabase("testdb", invalidDbConfig)
      ).rejects.toThrow("Invalid database config");
    });

    it("should create default config if config file not found", async () => {
      // Create a new ConfigManager and delete its config file
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);

      // Delete config file
      try {
        await fs.unlink(TEST_CONFIG_PATH);
      } catch (err) {
        // Ignore if file doesn't exist
      }

      const dbConfig: DbEntry = {
        url: "postgresql://user:pass@localhost:5432/testdb",
        ttl: 30000,
      };

      // Should not throw an error, but create a default config
      await expect(
        tempConfigManager.addDatabase("testdb", dbConfig)
      ).resolves.toBeUndefined();

      // Verify the database was added to the default config
      const config = await tempConfigManager.loadConfig();
      expect(config!.databases).toHaveProperty("testdb");
    });
  });

  describe("updateDatabase", () => {
    it("should update existing database config", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await configManager.updateDatabase("testdb", { ttl: 45000 });

      const config = await configManager.loadConfig();
      expect(config!.databases.testdb!.ttl).toBe(45000);
      expect(config!.databases.testdb!.url).toBe(
        "postgresql://user:pass@localhost:5432/testdb"
      );
    });

    it("should throw error if database name not found", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await expect(
        configManager.updateDatabase("nonexistent", { ttl: 45000 })
      ).rejects.toThrow("Database name 'nonexistent' not found");
    });

    it("should throw error for invalid updated config", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await expect(
        configManager.updateDatabase("testdb", { ttl: -1 })
      ).rejects.toThrow("Invalid updated database config");
    });

    it("should create default config if config file not found", async () => {
      // Create a new ConfigManager and delete its config file
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);

      // Delete config file
      try {
        await fs.unlink(TEST_CONFIG_PATH);
      } catch (err) {
        // Ignore if file doesn't exist
      }

      // Should throw "Database name 'testdb' not found" because the default config is empty
      await expect(
        tempConfigManager.updateDatabase("testdb", { ttl: 45000 })
      ).rejects.toThrow("Database name 'testdb' not found");
    });
  });

  describe("removeDatabase", () => {
    it("should remove existing database from config", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
          anotherdb: {
            url: "postgresql://user:pass@localhost:5432/anotherdb",
            ttl: 40000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await configManager.removeDatabase("testdb");

      const config = await configManager.loadConfig();
      expect(config!.databases).not.toHaveProperty("testdb");
      expect(config!.databases).toHaveProperty("anotherdb");
    });

    it("should throw error if database name not found", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await expect(configManager.removeDatabase("nonexistent")).rejects.toThrow(
        "Database name 'nonexistent' not found"
      );
    });

    it("should throw error if database not found in default config", async () => {
      // Create a new ConfigManager and delete its config file
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);

      // Delete config file
      try {
        await fs.unlink(TEST_CONFIG_PATH);
      } catch (err) {
        // Ignore if file doesn't exist
      }

      // Should throw "Database name 'testdb' not found" because the default config is empty
      await expect(tempConfigManager.removeDatabase("testdb")).rejects.toThrow(
        "Database name 'testdb' not found"
      );
    });
  });

  describe("getConfig", () => {
    it("should return specific database config", async () => {
      const dbConfig: DbEntry = {
        url: "postgresql://user:pass@localhost:5432/testdb",
        ttl: 30000,
      };
      const initialConfig: Config = {
        databases: {
          testdb: dbConfig,
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const result = await configManager.getConfig("testdb");

      expect(result).toEqual(dbConfig);
    });

    it("should throw error if database name not found", async () => {
      const initialConfig: Config = {
        databases: {
          testdb: {
            url: "postgresql://user:pass@localhost:5432/testdb",
            ttl: 30000,
          },
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await expect(configManager.getConfig("nonexistent")).rejects.toThrow(
        "Database 'nonexistent' not found"
      );
    });

    it("should throw error if database not found in default config", async () => {
      // Create a new ConfigManager and delete its config file
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);

      // Delete config file
      try {
        await fs.unlink(TEST_CONFIG_PATH);
      } catch (err) {
        // Ignore if file doesn't exist
      }

      // Should throw "No databases are configured" because the default config is empty
      await expect(tempConfigManager.getConfig("testdb")).rejects.toThrow(
        "No databases are configured"
      );
    });

    it("should handle case when no databases are configured", async () => {
      const initialConfig: Config = {
        databases: {},
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      await expect(configManager.getConfig("testdb")).rejects.toThrow(
        "No databases are configured"
      );
    });
  });

  describe("listDatabases", () => {
    it("should return array of all database configs", async () => {
      const dbConfigs: DbEntry[] = [
        {
          url: "postgresql://user:pass@localhost:5432/testdb1",
          ttl: 30000,
        },
        {
          url: "postgresql://user:pass@localhost:5432/testdb2",
          ttl: 40000,
        },
      ];
      const initialConfig: Config = {
        databases: {
          testdb1: dbConfigs[0]!,
          testdb2: dbConfigs[1]!,
        },
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const result = await configManager.listDatabases();

      expect(result).toEqual(dbConfigs);
    });

    it("should return empty array when no databases configured", async () => {
      const initialConfig: Config = {
        databases: {},
        autoReload: true,
      };
      await configManager.saveConfig(initialConfig);

      const result = await configManager.listDatabases();

      expect(result).toEqual([]);
    });

    it("should return empty array if config file not found", async () => {
      // Create a new ConfigManager and delete its config file
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);

      // Delete config file
      try {
        await fs.unlink(TEST_CONFIG_PATH);
      } catch (err) {
        // Ignore if file doesn't exist
      }

      // Should not throw an error, but return an empty array
      const result = await tempConfigManager.listDatabases();
      expect(result).toEqual([]);
    });

    it("should validate each database config", async () => {
      // Create a config file with invalid database entry
      const invalidConfig = {
        databases: {
          testdb: {
            url: "not-a-valid-url",
            ttl: -1, // Invalid: negative TTL
          },
        },
        autoReload: true,
      };

      await fs.writeFile(
        TEST_CONFIG_PATH,
        JSON.stringify(invalidConfig, null, 2),
        "utf8"
      );

      // Create a new ConfigManager to read the invalid config
      const tempConfigManager = new ConfigManager(TEST_CONFIG_PATH);
      await expect(tempConfigManager.listDatabases()).rejects.toThrow(
        "Failed to load config: Invalid config:"
      );
    });
  });

  describe("pool configuration", () => {
    const url = "postgresql://user:pass@localhost:5432/testdb";

    it("should load a database entry that declares a pool block", async () => {
      await configManager.saveConfig({
        databases: {
          testdb: { url, ttl: 60000, pool: { max: 4 } },
        },
        autoReload: false,
      });

      const loaded = await configManager.loadConfig();

      expect(loaded?.databases.testdb?.pool).toEqual({ max: 4 });
    });

    it("should treat the pool block and its fields as optional", async () => {
      await configManager.saveConfig({
        databases: { testdb: { url, ttl: 60000 } },
        autoReload: false,
      });

      const loaded = await configManager.loadConfig();

      expect(loaded?.databases.testdb?.pool).toBeUndefined();
    });

    it.each([
      ["zero", 0],
      ["negative", -1],
      ["fractional", 2.5],
      ["non-numeric", "four"],
      ["wrong type", { max: 4 }],
    ])("should reject a pool maximum that is %s", async (_label, max) => {
      await fs.writeFile(
        TEST_CONFIG_PATH,
        JSON.stringify({
          databases: { testdb: { url, ttl: 60000, pool: { max } } },
          autoReload: false,
        }),
        "utf8"
      );

      await expect(configManager.loadConfig()).rejects.toThrow(
        /pool.*max|max.*pool/
      );
    });

    it("should load every pool option when all are declared", async () => {
      await configManager.saveConfig({
        databases: {
          testdb: {
            url,
            ttl: 60000,
            pool: {
              max: 4,
              idleTimeout: 0,
              connectionTimeout: 5,
              maxLifetime: 3600,
              prepare: false,
            },
          },
        },
        autoReload: false,
      });

      const loaded = await configManager.loadConfig();

      expect(loaded?.databases.testdb?.pool).toEqual({
        max: 4,
        idleTimeout: 0,
        connectionTimeout: 5,
        maxLifetime: 3600,
        prepare: false,
      });
    });

    it.each(["idleTimeout", "connectionTimeout", "maxLifetime"] as const)(
      "should accept zero for %s, meaning no limit where Bun says so",
      async (key) => {
        await configManager.saveConfig({
          databases: {
            testdb: { url, ttl: 60000, pool: { [key]: 0 } },
          },
          autoReload: false,
        });

        const loaded = await configManager.loadConfig();

        expect(loaded?.databases.testdb?.pool?.[key]).toBe(0);
      }
    );

    it.each([
      ["idleTimeout", -1],
      ["idleTimeout", "five"],
      ["idleTimeout", true],
      ["connectionTimeout", -1],
      ["connectionTimeout", "five"],
      ["connectionTimeout", true],
      ["maxLifetime", -1],
      ["maxLifetime", "five"],
      ["maxLifetime", true],
      ["prepare", "false"],
      ["prepare", 1],
      ["prepare", null],
    ])(
      "should reject a pool %s that is %p, naming the key",
      async (key, value) => {
        await fs.writeFile(
          TEST_CONFIG_PATH,
          JSON.stringify({
            databases: { testdb: { url, ttl: 60000, pool: { [key]: value } } },
            autoReload: false,
          }),
          "utf8"
        );

        await expect(configManager.loadConfig()).rejects.toThrow(key);
      }
    );

    it.each([
      ["idleTimeout", Infinity],
      ["connectionTimeout", Infinity],
      ["maxLifetime", Infinity],
    ] as const)(
      "should reject a non-finite %s",
      async (key, value) => {
        await expect(
          configManager.saveConfig({
            databases: {
              testdb: { url, ttl: 60000, pool: { [key]: value } },
            },
            autoReload: false,
          })
        ).rejects.toThrow(key);
      }
    );
  });
});


describe("config file pool validation errors", () => {
  it("names the option and the config file as the source", async () => {
    const tempDir = await fs.mkdtemp("/tmp/pg-mcp-test-");
    const configPath = join(tempDir, "config.json");
    try {
      await fs.writeFile(
        configPath,
        JSON.stringify({
          databases: {
            broken: {
              url: "postgresql://u:p@localhost:5432/db",
              ttl: 60000,
              pool: { max: 0 },
            },
          },
          autoReload: false,
        }),
        "utf8",
      );
      const manager = new ConfigManager(configPath);
      try {
        await manager.loadConfig();
        throw new Error("expected config validation to fail");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        expect(message).toMatch(/config file/i);
        expect(message).toContain("max");
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
