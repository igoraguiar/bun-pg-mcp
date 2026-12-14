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

    expect(resolved.options).toEqual({ max: 4 });
  });

  it("reports the config as the source of a configured maximum", () => {
    const resolved = resolvePool({ pool: { max: 4 } });

    expect(resolved.sources).toEqual({ max: "config" });
  });

  it("falls back to Bun's documented default maximum of ten", () => {
    const resolved = resolvePool({});

    // The literal comes from Bun's published default, not from the module.
    expect(resolved.options).toEqual({ max: 10 });
  });

  it("reports the default as the source when nothing is configured", () => {
    const resolved = resolvePool({});

    expect(resolved.sources).toEqual({ max: "default" });
  });

  it("falls back when no database entry is supplied at all", () => {
    expect(resolvePool(undefined)).toEqual({
      options: { max: 10 },
      sources: { max: "default" },
    });
  });

  it("resolves the same maximum for two entries declaring it", () => {
    const a = resolvePool({ pool: { max: 2 } });
    const b = resolvePool({ pool: { max: 2 } });

    expect(a).toEqual(b);
  });
});