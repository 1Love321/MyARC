import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: process.cwd() });
// Loading the lint configuration takes seconds under a full parallel run; pay it here, not inside a timed test.
beforeAll(() => eslint.lintText("", { filePath: "src/app/warm-up.ts" }), 60_000);

async function literalStringErrors(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter((message) => message.ruleId === "i18next/no-literal-string").length;
}

describe("the literal-string lint rule", () => {
  it("fails on text and user-facing attributes written into JSX in src/app and src/ui", async () => {
    expect(await literalStringErrors("src/app/sample.tsx", "export const Sample = () => <p>Renew membership</p>;\n")).toBe(1);
    expect(await literalStringErrors("src/ui/sample.tsx", 'export const Logo = () => <img src="/a.png" alt="Club logo" />;\n')).toBe(1);
    for (const attribute of ["title", "aria-label", "placeholder"]) {
      const code = `export const Field = () => <input type="text" ${attribute}="Your callsign" />;\n`;
      expect(await literalStringErrors("src/ui/sample.tsx", code), attribute).toBe(1);
    }
  });

  it("allows text from the message file and non-text attributes", async () => {
    const code = 'export const Intro = ({ t }: { t: (key: string) => string }) => <p className="ma-main" id="x">{t("intro")}</p>;\n';
    expect(await literalStringErrors("src/app/sample.tsx", code)).toBe(0);
    const props = 'export const B = ({ t }: { t: (key: string) => string }) => <Button variant="primary" aria-describedby="why"><StatusBadge tone="success">{t("a")}</StatusBadge></Button>;\n';
    expect(await literalStringErrors("src/app/sample.tsx", props)).toBe(0);
  });
}, 60_000);
