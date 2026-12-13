import { describe, it, expect } from "bun:test";
import { resolveMode, deriveToolCatalog, type ResolvedMode } from "../src/mode";
import { handlers } from "../src/handlers";

const ENV_VAR = "PG_MCP_SINGLE_DATABASE";

/**
 * The inspection/query tools that survive single-database mode. Written as a
 * literal list (not derived from the registry) so the assertion is an
 * independent statement of the expected surface.
 */
const INSPECTION_TOOLS = [
  "pg_get_server_version",
  "pg_list_schemas",
  "pg_list_tables",
  "pg_describe_table",
  "pg_describe_table_full",
  "pg_list_trigger_functions",
  "pg_describe_function",
  "pg_execute_query",
];

/** Tools that single-database mode must hide. */
const HIDDEN_TOOLS = [
  "pg_db_list",
  "pg_db_add",
  "pg_db_update",
  "pg_db_remove",
  "pg_db_reload",
  "get_url",
];

const OFF: ResolvedMode = { singleDatabase: false };
const ON: ResolvedMode = { singleDatabase: true };

describe("resolveMode — precedence matrix", () => {
  interface Case {
    name: string;
    cli?: { singleDatabase?: boolean; databaseUrl?: string };
    env?: Record<string, string | undefined>;
    config?: { singleDatabase?: boolean } | null;
    expected: ResolvedMode;
  }

  const cases: Case[] = [
    // --- nothing declared -------------------------------------------------
    { name: "no source declares the mode", expected: OFF },
    {
      name: "config explicitly false",
      config: { singleDatabase: false },
      expected: OFF,
    },
    {
      name: "config true",
      config: { singleDatabase: true },
      expected: ON,
    },

    // --- CLI flag ---------------------------------------------------------
    {
      name: "CLI flag alone enables",
      cli: { singleDatabase: true },
      expected: ON,
    },
    {
      name: "CLI flag beats a config false",
      cli: { singleDatabase: true },
      config: { singleDatabase: false },
      expected: ON,
    },
    {
      name: "an absent CLI flag does not veto a config true",
      cli: { singleDatabase: false },
      config: { singleDatabase: true },
      expected: ON,
    },
    {
      name: "CLI flag beats an env disable",
      cli: { singleDatabase: true },
      env: { [ENV_VAR]: "false" },
      expected: ON,
    },
    {
      name: "CLI flag beats an env disable and a config true",
      cli: { singleDatabase: true },
      env: { [ENV_VAR]: "0" },
      config: { singleDatabase: true },
      expected: ON,
    },

    // --- environment variable ---------------------------------------------
    {
      name: "env 'true' enables with no other source",
      env: { [ENV_VAR]: "true" },
      expected: ON,
    },
    {
      name: "env '1' enables",
      env: { [ENV_VAR]: "1" },
      expected: ON,
    },
    {
      name: "env 'yes' enables (anything not explicitly falsy)",
      env: { [ENV_VAR]: "yes" },
      expected: ON,
    },
    {
      name: "env enables over a config false",
      env: { [ENV_VAR]: "true" },
      config: { singleDatabase: false },
      expected: ON,
    },
    {
      name: "env 'false' disables a config true",
      env: { [ENV_VAR]: "false" },
      config: { singleDatabase: true },
      expected: OFF,
    },
    {
      name: "env '0' disables a config true",
      env: { [ENV_VAR]: "0" },
      config: { singleDatabase: true },
      expected: OFF,
    },
    {
      name: "an empty env value disables a config true",
      env: { [ENV_VAR]: "" },
      config: { singleDatabase: true },
      expected: OFF,
    },
    {
      name: "env 'FALSE' is falsy regardless of case",
      env: { [ENV_VAR]: "FALSE" },
      config: { singleDatabase: true },
      expected: OFF,
    },
    {
      name: "surrounding whitespace is ignored",
      env: { [ENV_VAR]: "  true  " },
      expected: ON,
    },
    {
      name: "an unset env var falls through to the config",
      env: { OTHER_VAR: "true" },
      config: { singleDatabase: true },
      expected: ON,
    },

    // --- --database-url wins over everything ------------------------------
    {
      name: "--database-url implies the mode",
      cli: { databaseUrl: "postgresql://u:p@host:5432/db" },
      expected: {
        singleDatabase: true,
        fixedDatabaseUrl: "postgresql://u:p@host:5432/db",
      },
    },
    {
      name: "--database-url beats an env disable",
      cli: { databaseUrl: "postgresql://u:p@host:5432/db" },
      env: { [ENV_VAR]: "false" },
      expected: {
        singleDatabase: true,
        fixedDatabaseUrl: "postgresql://u:p@host:5432/db",
      },
    },
    {
      name: "--database-url beats a config false",
      cli: { databaseUrl: "postgresql://u:p@host:5432/db" },
      config: { singleDatabase: false },
      expected: {
        singleDatabase: true,
        fixedDatabaseUrl: "postgresql://u:p@host:5432/db",
      },
    },
    {
      name: "--database-url beats an explicit CLI flag",
      cli: {
        singleDatabase: true,
        databaseUrl: "postgresql://u:p@host:5432/db",
      },
      expected: {
        singleDatabase: true,
        fixedDatabaseUrl: "postgresql://u:p@host:5432/db",
      },
    },
    {
      name: "an empty --database-url is not a declaration",
      cli: { databaseUrl: "" },
      env: { [ENV_VAR]: "true" },
      expected: ON,
    },
    {
      name: "a whitespace-only --database-url is not a declaration",
      cli: { databaseUrl: "   " },
      config: { singleDatabase: true },
      expected: ON,
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      expect(resolveMode(c.cli ?? {}, c.env ?? {}, c.config ?? null)).toEqual(
        c.expected,
      );
    });
  }
});

describe("deriveToolCatalog", () => {
  it("is the full static registry when the mode is off", () => {
    const catalog = deriveToolCatalog(OFF);
    expect(catalog.tools.map((t) => t.name)).toEqual(
      handlers.map((h) => h.name),
    );
    // Argument shapes are carried through untouched, including the `database`
    // argument on every tool that has one.
    expect(catalog.tools.map((t) => Object.keys(t.schema))).toEqual(
      handlers.map((h) => Object.keys(h.schema)),
    );
    expect(
      Object.keys(catalog.tools.find((t) => t.name === "pg_list_tables")!.schema),
    ).toContain("database");
    expect(Object.keys(catalog.genTypesArgs)).toEqual([
      "database",
      "schema",
      "tables",
    ]);
  });

  it("omits the database-management tools and get_url in single-database mode", () => {
    const names = deriveToolCatalog(ON).tools.map((t) => t.name);
    for (const hidden of HIDDEN_TOOLS) {
      expect(names).not.toContain(hidden);
    }
    expect(names).toEqual(INSPECTION_TOOLS);
  });

  it("strips the database argument from every remaining tool schema", () => {
    for (const tool of deriveToolCatalog(ON).tools) {
      expect(Object.keys(tool.schema)).not.toContain("database");
    }
  });

  it("keeps every other argument untouched", () => {
    const tools = deriveToolCatalog(ON).tools;
    expect(Object.keys(tools.find((t) => t.name === "pg_list_tables")!.schema)).toEqual(["schema"]);
    expect(Object.keys(tools.find((t) => t.name === "pg_describe_table")!.schema)).toEqual([
      "schema",
      "table",
    ]);
  });

  it("drops the database argument from the gen_types prompt", () => {
    expect(Object.keys(deriveToolCatalog(ON).genTypesArgs)).toEqual([
      "schema",
      "tables",
    ]);
  });

  it("leaves the static registry untouched", () => {
    const before = handlers.map((h) => Object.keys(h.schema));
    deriveToolCatalog(ON);
    expect(handlers.map((h) => Object.keys(h.schema))).toEqual(before);
    expect(handlers.map((h) => h.name)).toContain("get_url");
  });
});