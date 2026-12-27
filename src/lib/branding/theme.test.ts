import { describe, expect, it } from "vitest";
import { chromaHue, contrastRatio, hueOf, lightnessOf } from "./contrast";
import { clubTheme, deriveClubColors, fixedTokens, type ThemeColors } from "./theme";

const samples = [
  "#8c1d2f", "#e8b923", "#2e7d32", "#0d5c63", "#000000", "#ffffff", "#808080", "#ffff00",
  "#00ffff", "#ff00ff", "#0000ff", "#ff0000", "#00ff00", "#1a237e", "#f5f5dc", "#ff6f00",
  "#4a148c", "#e91e63", "#795548", "#b0bec5",
];

const hueGap = (a: string, b: string) => {
  const d = Math.abs(hueOf(a) - hueOf(b)) % 360;
  return Math.min(d, 360 - d);
};

function checkPairs(t: ThemeColors, theme: "light" | "dark") {
  const f = fixedTokens[theme];
  const text: [string, string][] = [
    [t.brand, f.surface], [t.brand, f["surface-raised"]], [t.brand, f["surface-sunken"]],
    [t.brand, t["brand-soft"]], [t["on-brand"], t.brand], [t["on-brand"], t["brand-strong"]],
    [f.ink, t["brand-soft"]],
  ];
  if (t.header) text.push([t["on-header"]!, t.header]);
  for (const [fg, bg] of text) expect(contrastRatio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  for (const fill of [t.brand, t["brand-strong"]]) {
    for (const g of [f.surface, f["surface-raised"], f["surface-sunken"]]) {
      expect(contrastRatio(fill, g), `${fill} fill on ${g}`).toBeGreaterThanOrEqual(3);
    }
  }
}

describe("deriveClubColors", () => {
  it.each(samples)("keeps every pair at AA for primary and secondary %s", (color) => {
    const derived = deriveClubColors({ primary: color, secondary: color });
    checkPairs(derived.light, "light");
    checkPairs(derived.dark, "dark");
  });

  it("uses a color that already passes exactly", () => {
    expect(deriveClubColors({ primary: "#8C1D2F" }).light.brand).toBe("#8c1d2f");
    expect(deriveClubColors({ primary: "#E8B923" }).dark.brand).toBe("#e8b923");
    expect(deriveClubColors({ primary: "#8C1D2F" }).changed).toEqual({ light: false, dark: true, header: false });
  });

  it("matches the examples in the design system", () => {
    expect(deriveClubColors({ primary: "#8c1d2f" }).dark.brand).toBe("#db676f");
    expect(deriveClubColors({ primary: "#e8b923" }).light.brand).toBe("#836600");
    const green = deriveClubColors({ primary: "#2e7d32" });
    const near = (a: string, b: string) =>
      [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 1);
    expect(near(green.light.brand, "#29782d")).toBe(true);
    expect(near(green.dark.brand, "#529f53")).toBe(true);
  });

  it("keeps the chosen hue when it changes a color", () => {
    for (const color of ["#8c1d2f", "#e8b923", "#2e7d32", "#e91e63", "#4a148c"]) {
      const d = deriveClubColors({ primary: color, secondary: color });
      for (const t of [d.light, d.dark]) {
        for (const derived of [t.brand, t["brand-strong"], t["brand-soft"], t.header!]) {
          expect(hueGap(derived, color), `${derived} from ${color}`).toBeLessThan(4);
        }
      }
    }
    const gold = deriveClubColors({ primary: "#e8b923" });
    expect(contrastRatio(gold.light.brand, "#ffffff")).toBeLessThan(6);
  });

  it("places brand-soft and brand-strong as the design system says", () => {
    for (const color of samples) {
      const d = deriveClubColors({ primary: color });
      expect(lightnessOf(d.light["brand-soft"])).toBeCloseTo(0.94, 2);
      expect(lightnessOf(d.dark["brand-soft"])).toBeCloseTo(0.27, 2);
      expect(chromaHue(d.light["brand-soft"]).c).toBeLessThanOrEqual(0.043);
      expect(chromaHue(d.dark["brand-soft"]).c).toBeLessThanOrEqual(0.053);
      // Near black (light) or white (dark) there is no room, and brand-strong stops at the end.
      const lightRoom = Math.min(0.065, lightnessOf(d.light.brand) - 0.005);
      const darkRoom = Math.min(0.075, 0.995 - lightnessOf(d.dark.brand));
      expect(lightnessOf(d.light.brand) - lightnessOf(d.light["brand-strong"]), color).toBeGreaterThanOrEqual(lightRoom);
      expect(lightnessOf(d.dark["brand-strong"]) - lightnessOf(d.dark.brand), color).toBeGreaterThanOrEqual(darkRoom);
    }
  });

  it("reports when it nudges the header", () => {
    const d = deriveClubColors({ secondary: "#808080" });
    expect(d.changed.header).toBe(true);
    expect(d.light.header).not.toBe("#808080");
  });

  it("uses a secondary color that already passes as the header", () => {
    const d = deriveClubColors({ secondary: "#1a237e" });
    expect(d.light.header).toBe("#1a237e");
    expect(d.light["on-header"]).toBe("#ffffff");
    expect(deriveClubColors({ secondary: "#f5f5dc" }).dark["on-header"]).toBe("#172126");
  });
});

describe("clubTheme", () => {
  it("sets only the club tokens, in light and dark", () => {
    const css = clubTheme({ primary: "#e8b923", secondary: "#8c1d2f" });
    const names = [...css.matchAll(/(--[a-z-]+):/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["--brand", "--brand-strong", "--brand-soft", "--on-brand", "--header", "--on-header"]),
    );
    expect(names).toHaveLength(18);
    expect(css).toContain(":root {");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain(':root:not([data-theme="light"]) {');
    expect(css).toContain(':root[data-theme="dark"] {');
  });

  it("puts each theme's derived values in its own blocks", () => {
    const colors = { primary: "#2e7d32", secondary: "#e8b923" };
    const d = deriveClubColors(colors);
    const css = clubTheme(colors);
    const blocks = [...css.matchAll(/\{([^{}]*)\}/g)].map((m) => Object.fromEntries(
      [...m[1]!.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map((x) => [x[1], x[2]]),
    ));
    expect(blocks).toEqual([d.light, d.dark, d.dark]);
    expect(css.indexOf(":root {")).toBeLessThan(css.indexOf("@media"));
    expect(css.indexOf("@media")).toBeLessThan(css.indexOf(':root:not([data-theme="light"])'));
    expect(css.indexOf(':root:not([data-theme="light"])')).toBeLessThan(css.indexOf(':root[data-theme="dark"]'));
  });

  it("leaves out what the club did not set", () => {
    expect(clubTheme({})).toBe("");
    expect(clubTheme({ primary: "#2e7d32" })).not.toContain("--header");
    expect(clubTheme({ secondary: "#2e7d32" })).not.toContain("--brand");
  });

  it("rejects a color that is not a hex value", () => {
    expect(() => clubTheme({ primary: "red; } body { display: none" })).toThrow(TypeError);
    expect(() => clubTheme({ secondary: "#fff" })).toThrow(TypeError);
  });
});
