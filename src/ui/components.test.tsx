import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusBadge, TextField, type StatusTone } from "./index";

describe("StatusBadge", () => {
  it.each<StatusTone>(["success", "warning", "danger", "info"])("shows an icon and the word for %s", (tone) => {
    const word = "Active";
    const html = renderToStaticMarkup(<StatusBadge tone={tone}>{word}</StatusBadge>);
    expect(html).toContain(`ma-badge ma-badge-${tone}`);
    expect(html).toMatch(/<svg[^>]*class="[^"]*ma-icon[^"]*"[^>]*aria-hidden="true"/);
    expect(html).toContain("Active");
  });
});

describe("TextField", () => {
  it("puts the label before the input and the error, with an icon, after it", () => {
    const props = { label: "Callsign", errorMessage: "Enter your callsign" };
    const html = renderToStaticMarkup(<TextField {...props} isInvalid />);
    const label = html.indexOf("Callsign</label>");
    const input = html.indexOf("<input");
    const error = html.indexOf("Enter your callsign");
    expect(label).toBeGreaterThan(-1);
    expect(label).toBeLessThan(input);
    expect(input).toBeLessThan(error);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
    expect(html.slice(input)).toMatch(/class="ma-error"[^>]*>.*<svg[^>]*ma-icon/);
    const errorId = /class="ma-error" id="([^"]+)"/.exec(html)?.[1];
    expect(errorId).toBeTruthy();
    expect(/aria-describedby="([^"]+)"/.exec(html)?.[1]).toContain(errorId);
  });
});

describe("src/ui/components.css", () => {
  it("uses tokens, not colors or fonts written in", () => {
    const css = readFileSync(new URL("./components.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|color\(/i);
    // Color properties may only use tokens or keywords that carry no color of their own.
    const colorValues = [...css.matchAll(/(?:^|[;{\s])(?:color|background(?:-color)?|border(?:-[a-z]+)*-color|border|outline|fill|stroke|box-shadow)\s*:\s*([^;}]+)/g)];
    expect(colorValues.length).toBeGreaterThan(0);
    for (const [, value] of colorValues) {
      const words = value!.replace(/var\([^)]*\)/g, "").match(/[a-z][a-z-]*/gi) ?? [];
      expect(words.filter((word) => !["solid", "none", "transparent", "inherit", "currentColor", "px", "rem", "inset"].includes(word))).toEqual([]);
    }
    expect(css).not.toMatch(/font-family|font:\s*(?!inherit)/);
  });
});
