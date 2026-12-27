import { describe, expect, it } from "vitest";
import { contrastRatio, hueOf, lightnessOf, moveLightness, suggestFix } from "./contrast";

describe("contrastRatio", () => {
  it("matches the WCAG 2.2 formula for known pairs", () => {
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    expect(contrastRatio("#ffffff", "#000000")).toBe(21);
    expect(contrastRatio("#0D5C63", "#0d5c63")).toBe(1);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });

  it("rejects anything that is not a 6-digit hex color", () => {
    for (const bad of ["#fff", "red", "#12345g", "123456", "#1234567", "#123456;}body{"]) {
      expect(() => contrastRatio(bad, "#ffffff")).toThrow(TypeError);
    }
  });
});

describe("suggestFix", () => {
  it("returns a color that already passes unchanged", () => {
    expect(suggestFix("#0d5c63", "#ffffff", 4.5)).toBe("#0d5c63");
  });

  it("returns the nearest passing color of the same hue", () => {
    const fixed = suggestFix("#e8b923", "#ffffff", 4.5);
    expect(fixed).not.toBeNull();
    expect(contrastRatio(fixed!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(hueOf(fixed!) - hueOf("#e8b923"))).toBeLessThan(3);
    // Nearest: one step less change fails.
    expect(contrastRatio(fixed!, "#ffffff")).toBeLessThan(4.8);
  });

  it("lightens on a dark ground", () => {
    const fixed = suggestFix("#8c1d2f", "#172124", 4.5)!;
    expect(contrastRatio(fixed, "#172124")).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(hueOf(fixed) - hueOf("#8c1d2f"))).toBeLessThan(3);
  });

  it("takes the nearer of the darker and lighter passing colors", () => {
    for (const [color, ground] of [["#8a8a8a", "#777777"], ["#6e6e6e", "#777777"], ["#3c7d9e", "#5a8fa8"]] as const) {
      const passes = (hex: string) => contrastRatio(hex, ground) >= 3;
      const darker = moveLightness(color, "darker", passes)!;
      const lighter = moveLightness(color, "lighter", passes)!;
      const fixed = suggestFix(color, ground, 3)!;
      const gap = (hex: string) => Math.abs(lightnessOf(hex) - lightnessOf(color));
      expect([darker, lighter]).toContain(fixed);
      expect(gap(fixed)).toBe(Math.min(gap(darker), gap(lighter)));
    }
    expect(suggestFix("#8a8a8a", "#777777", 3)).not.toBe(suggestFix("#6e6e6e", "#777777", 3));
  });

  it("rejects a ground that is not a hex color", () => {
    expect(() => suggestFix("#777777", "white", 4.5)).toThrow(TypeError);
  });

  it("returns null when no lightness reaches the target", () => {
    expect(suggestFix("#777777", "#777777", 21)).toBeNull();
  });
});
