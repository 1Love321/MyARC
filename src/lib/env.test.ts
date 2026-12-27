import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_ENV, findEnvReads } from "./env";

const srcDir = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry.name) ? [path] : [];
  });
}

// Fixtures are built by concatenation so this file doesn't trip its own scan.
const pe = "process" + ".env";
const proc = "pro" + "cess";

describe("findEnvReads", () => {
  it("allows the four permitted names", () => {
    for (const name of ALLOWED_ENV) {
      expect(findEnvReads(`const a = ${proc}?.env?.${name};`)).toEqual([]);
      expect(findEnvReads(`const a = ${pe}.${name};`)).toEqual([]);
      expect(findEnvReads(`const a = ${pe}["${name}"];`)).toEqual([]);
    }
  });

  it.each([
    ["dot access", `${pe}.SMTP_PASSWORD`],
    ["bracket access", `${pe}['API_KEY']`],
    ["dynamic access", `${pe}[name]`],
    ["destructuring", `const { SECRET } = ${pe};`],
    ["passing it whole", `start(${pe});`],
    ["spacing", `${proc} . env . SECRET`],
    ["import from node:process", `import { env } from "node:${proc}";`],
    ["import from process", `import { argv, env as e } from '${proc}';`],
    ["namespace import", `import * as p from "node:${proc}";`],
    ["default import", `import p from "${proc}";`],
    ["require", `const { env } = require("node:${proc}");`],
    ["dynamic import", `const p = await import("${proc}");`],
    ["destructuring env from process", `const { env } = ${proc};`],
    ["bracket env", `${proc}["env"].SECRET`],
    ["optional chaining", `${proc}?.env.SECRET`],
  ])("reports %s", (_label, code) => {
    expect(findEnvReads(code)).toHaveLength(1);
  });
});

describe("environment reads in src/", () => {
  it("reads no environment variable except DATABASE_URL, MYARC_KEY_PATH, NODE_ENV and PORT", () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.flatMap((file) =>
      findEnvReads(readFileSync(file, "utf8")).map((hit) => `${relative(srcDir, file)}: ${hit}`),
    );
    expect(offenders).toEqual([]);
  });
});
