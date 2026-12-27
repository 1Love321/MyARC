import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { getTranslations } from "next-intl/server";
import { describe, expect, it } from "vitest";
import messages from "../../messages/en-US.json";
import { findMessageKeys, hasMessage } from "./keys";

describe("findMessageKeys", () => {
  it("finds keys from useTranslations and getTranslations, with their namespace", () => {
    const source = `
      const t = useTranslations("home");
      const tApp = await getTranslations("app");
      const tAll = await getTranslations();
      t("intro"); tApp('name'); t.rich("logoAlt", {}); tAll("app.description");`;
    expect(findMessageKeys(source)).toEqual({
      keys: ["home.intro", "home.logoAlt", "app.name", "app.description"],
      problems: [],
    });
  });

  it("reads the namespace from an options object", () => {
    const source = `const t = await getTranslations({ locale, namespace: "home" }); t("intro");`;
    expect(findMessageKeys(source).keys).toEqual(["home.intro"]);
  });

  it("reports a key it cannot check", () => {
    const source = 'const t = useTranslations("home"); t(name); t(`a.${b}`);';
    expect(findMessageKeys(source).problems).toEqual(["t(name", "t(`a.${b}`"]);
  });

  it("reports a translator the file did not create", () => {
    const source = 'export const Intro = ({ t }) => <p>{t("intro")}</p>;';
    expect(findMessageKeys(source).problems).toEqual(["t is not created in this file"]);
  });
});

// The type-check fails on a missing key: tsc reports an error if this line stops being one.
export function missingKeyFailsTypeCheck(t: Awaited<ReturnType<typeof getTranslations<"home">>>) {
  // @ts-expect-error "missing" is not a key in messages/en-US.json.
  return t("missing");
}

describe("hasMessage", () => {
  it("finds nested keys and rejects missing ones and namespaces", () => {
    expect(hasMessage(messages, "home.intro")).toBe(true);
    expect(hasMessage(messages, "home.missing")).toBe(false);
    expect(hasMessage(messages, "home")).toBe(false);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("messages/en-US.json", () => {
  // keys.ts is skipped: its own patterns look like translator calls.
  const files = sourceFiles(join(import.meta.dirname, "..")).filter((file) => file !== join(import.meta.dirname, "keys.ts"));

  it("holds every key the code uses", () => {
    const missing: string[] = [];
    const unchecked: string[] = [];
    let used = 0;
    for (const file of files) {
      const { keys, problems } = findMessageKeys(readFileSync(file, "utf8"));
      const name = relative(process.cwd(), file);
      used += keys.length;
      missing.push(...keys.filter((key) => !hasMessage(messages, key)).map((key) => `${name}: ${key}`));
      unchecked.push(...problems.map((problem) => `${name}: ${problem}`));
    }
    expect(used).toBeGreaterThan(0);
    expect(missing).toEqual([]);
    expect(unchecked).toEqual([]);
  });
});
