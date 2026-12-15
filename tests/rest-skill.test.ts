import { describe, test, expect } from "bun:test";
import { resolve } from "path";

const PROJECT_ROOT = resolve(import.meta.dir, "..");

describe("--mode rest --skill", () => {
  test("prints the REST skill and exits without starting the server", () => {
    const result = Bun.spawnSync(
      ["bun", "run", resolve(PROJECT_ROOT, "src/index.ts"), "--mode", "rest", "--skill"],
      { cwd: PROJECT_ROOT, stdout: "pipe", stderr: "pipe" },
    );

    expect(result.exitCode).toBe(0);
    const stdout = result.stdout.toString();
    expect(stdout).toContain("name: pg-mcp-rest");
    expect(stdout).toContain("POST /api/invoke");
    expect(stdout).toContain("GET /api/tools");
    expect(stdout).toContain("GET /healthz");
    expect(stdout).toContain("Authorization: Bearer <token>");
    expect(result.stderr.toString()).toBe("");
  });
});
