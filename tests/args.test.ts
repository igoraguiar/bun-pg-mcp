import { test, expect, describe } from "bun:test";
import { parseMainArgs } from "../src/args";

describe("parseMainArgs", () => {
  test("defaults when no args provided", () => {
    const args = parseMainArgs([]);
    expect(args.mode).toBe("stdio");
    expect(args.httpHost).toBe("0.0.0.0");
    expect(args.httpPort).toBe("3838");
    expect(args.version).toBe(false);
  });

  test("parses mode flag", () => {
    const args = parseMainArgs(["--mode", "cli"]);
    expect(args.mode).toBe("cli");
  });

  test("parses http host and port", () => {
    const args = parseMainArgs(["--http-host", "127.0.0.1", "--http-port", "5000"]);
    expect(args.httpHost).toBe("127.0.0.1");
    expect(args.httpPort).toBe("5000");
  });

  test("parses version flag", () => {
    const args = parseMainArgs(["--version"]);
    expect(args.version).toBe(true);
  });

  test("ignores unknown flags", () => {
    const args = parseMainArgs(["--mode", "http", "--table", "foo", "--unknown"]);
    expect(args.mode).toBe("http");
    expect(args.httpHost).toBe("0.0.0.0");
  });

  test("detects general help", () => {
    const args = parseMainArgs(["--help"]);
    expect(args.help).toBe(true);
    expect(args.helpTool).toBeUndefined();
    expect(args.mode).toBe("stdio");
  });

  test("detects short help flag", () => {
    const args = parseMainArgs(["-h"]);
    expect(args.help).toBe(true);
    expect(args.helpTool).toBeUndefined();
  });

  test("detects tool-specific help", () => {
    const args = parseMainArgs(["--help", "pg_list_tables"]);
    expect(args.helpTool).toBe("pg_list_tables");
    expect(args.help).toBe(false);
  });

  test("help is recorded alongside mode and version flags", () => {
    const args = parseMainArgs(["--help", "--mode", "http"]);
    expect(args.help).toBe(true);
    expect(args.mode).toBe("http");
  });

  test("mode accepts http", () => {
    const args = parseMainArgs(["--mode", "http", "--http-host", "0.0.0.0", "--http-port", "3838", "--version"]);
    expect(args.mode).toBe("http");
    expect(args.version).toBe(true);
  });

  test("defaults rest flags when unspecified", () => {
    const args = parseMainArgs([]);
    expect(args.restHost).toBe("");
    expect(args.restPort).toBe("3839");
    expect(args.apiToken).toBeUndefined();
  });

  test("parses rest host, port and api-token flags", () => {
    const args = parseMainArgs([
      "--mode",
      "rest",
      "--rest-host",
      "127.0.0.1",
      "--rest-port",
      "5678",
      "--api-token",
      "s3cret",
    ]);
    expect(args.mode).toBe("rest");
    expect(args.restHost).toBe("127.0.0.1");
    expect(args.restPort).toBe("5678");
    expect(args.apiToken).toBe("s3cret");
  });

  test("defaults singleDatabase to false", () => {
    const args = parseMainArgs([]);
    expect(args.singleDatabase).toBe(false);
  });

  test("parses single-database flag", () => {
    const args = parseMainArgs(["--single-database"]);
    expect(args.singleDatabase).toBe(true);
  });

  test("single-database flag tolerates existing flags", () => {
    const args = parseMainArgs([
      "--single-database",
      "--mode",
      "http",
      "--http-port",
      "5000",
    ]);
    expect(args.singleDatabase).toBe(true);
    expect(args.mode).toBe("http");
    expect(args.httpPort).toBe("5000");
  });

  test("single-database flag after a mode flag", () => {
    const args = parseMainArgs(["--mode", "cli", "--single-database"]);
    expect(args.mode).toBe("cli");
    expect(args.singleDatabase).toBe(true);
  });

  test("single-database flag tolerates unknown flags", () => {
    const args = parseMainArgs(["--single-database", "--unknown", "--mode", "stdio"]);
    expect(args.singleDatabase).toBe(true);
    expect(args.mode).toBe("stdio");
  });

  test("defaults databaseUrl to undefined", () => {
    const args = parseMainArgs([]);
    expect(args.databaseUrl).toBeUndefined();
  });

  test("parses database-url flag", () => {
    const url = "postgresql://user:pass@localhost:5432/mydb";
    const args = parseMainArgs(["--database-url", url]);
    expect(args.databaseUrl).toBe(url);
  });

  test("database-url flag tolerates existing flags", () => {
    const url = "postgresql://user:pass@localhost:5432/mydb";
    const args = parseMainArgs(["--database-url", url, "--mode", "stdio"]);
    expect(args.databaseUrl).toBe(url);
    expect(args.mode).toBe("stdio");
  });

  test("database-url flag after a mode flag", () => {
    const url = "postgresql://user:pass@localhost:5432/mydb";
    const args = parseMainArgs(["--mode", "cli", "--database-url", url]);
    expect(args.mode).toBe("cli");
    expect(args.databaseUrl).toBe(url);
  });

  test("defaults skill to false", () => {
    expect(parseMainArgs([]).skill).toBe(false);
  });

  test("parses --skill in rest mode without consuming the next arg", () => {
    const args = parseMainArgs(["--mode", "rest", "--skill", "--rest-port", "5678"]);
    expect(args.mode).toBe("rest");
    expect(args.skill).toBe(true);
    expect(args.restPort).toBe("5678");
  });
});


describe("parseMainArgs — pool flags", () => {
  test("defaults pool flags to an empty object", () => {
    expect(parseMainArgs([]).pool).toEqual({});
  });

  test("parses every pool flag as a raw string input for the resolver", () => {
    const args = parseMainArgs([
      "--pool-max",
      "4",
      "--pool-idle-timeout",
      "15",
      "--pool-connection-timeout",
      "5",
      "--pool-max-lifetime",
      "3600",
      "--pool-prepare",
      "false",
    ]);

    expect(args.pool).toEqual({
      max: "4",
      idleTimeout: "15",
      connectionTimeout: "5",
      maxLifetime: "3600",
      prepare: "false",
    });
  });

  test("pool flags coexist with existing flags", () => {
    const args = parseMainArgs([
      "--mode",
      "rest",
      "--pool-max",
      "8",
      "--single-database",
      "--rest-port",
      "5678",
    ]);

    expect(args.mode).toBe("rest");
    expect(args.singleDatabase).toBe(true);
    expect(args.restPort).toBe("5678");
    expect(args.pool).toEqual({ max: "8" });
  });
});
