import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const stylesheets = ["docs/design/system/components/bundle.css", "src/ui/components.css"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const defined = new Set(
  stylesheets.flatMap((file) =>
    [...readFileSync(path.join(root, file), "utf8").matchAll(/\.(ma-[a-z0-9-]+)/g)].map((m) => m[1]!),
  ),
);

describe("design system classes", () => {
  it("defines every ma-* class used in src/", () => {
    const missing = new Set<string>();
    for (const file of sourceFiles(path.join(root, "src"))) {
      const text = readFileSync(file, "utf8");
      // A name ending in "-" is a prefix completed at run time, such as `ma-badge-${tone}`.
      for (const [name] of text.matchAll(/\bma-[a-z0-9-]*[a-z0-9]\b(?!-)/g)) {
        if (!defined.has(name)) missing.add(`${name} (${path.relative(root, file)})`);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("defines the heading styles from the design system's type scale", () => {
    const bundle = readFileSync(path.join(root, stylesheets[0]!), "utf8");
    const tokens = JSON.parse(readFileSync(path.join(root, "docs/design/system/tokens.json"), "utf8"));
    const headings = tokens.type.groups.find((g: { name: string }) => g.name === "Headings").styles;
    for (const name of ["title-1", "title-2", "title-3"]) {
      const style = headings.find((s: { name: string }) => s.name === name);
      const rule = new RegExp(`\\.ma-${name} \\{([^}]*)\\}`).exec(bundle)?.[1] ?? "";
      expect(rule, name).toContain(`font-size: ${style.fontSize};`);
      expect(rule, name).toContain(`line-height: ${style.lineHeight};`);
      expect(rule, name).toContain(`font-weight: ${style.fontWeight};`);
    }
  });
});
