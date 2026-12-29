import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RadioGroup, Select, StatusBadge, TextField, type StatusTone } from "./index";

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

  it("renders a labelled text area for several lines with multiline", () => {
    const props = { label: "Message" };
    const html = renderToStaticMarkup(<TextField {...props} multiline />);
    expect(html).toMatch(/<textarea[^>]*class="ma-input ma-textarea"[^>]*rows="5"/);
    expect(html).not.toContain("<input");
    const id = /<textarea[^>]*id="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`for="${id}"`);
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

describe("Select", () => {
  const options = [{ id: "AZ", label: "Arizona" }, { id: "NM", label: "New Mexico" }];
  const props = { label: "State", options, errorMessage: "Choose the state" };

  it("puts the label before the button and the error, with an icon, after it", () => {
    const html = renderToStaticMarkup(<Select {...props} isInvalid />);
    const label = html.indexOf("State</");
    const button = html.indexOf("<button");
    const error = html.indexOf("Choose the state");
    expect(label).toBeGreaterThan(-1);
    expect(label).toBeLessThan(button);
    expect(button).toBeLessThan(error);
    expect(html).toMatch(/<button[^>]*class="ma-input ma-select-button"/);
    expect(html.slice(button)).toMatch(/class="ma-error"[^>]*>.*<svg[^>]*ma-icon/);
    const errorId = /class="ma-error" id="([^"]+)"/.exec(html)?.[1];
    expect(errorId).toBeTruthy();
    expect(/<button[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1]).toContain(errorId);
  });

  it("submits its value with a form when it has a name", () => {
    const html = renderToStaticMarkup(<Select {...props} name="state" value="NM" />);
    expect(html).toMatch(/<select[^>]*name="state"/);
    expect(html).toMatch(/<option value="NM" selected=""|<option selected="" value="NM"/);
  });
});

describe("RadioGroup", () => {
  const options = [
    { id: "individual", label: "Individual", details: "$25.00 a year" },
    { id: "family", label: "Family" },
  ];
  const props = { label: "Membership type", options, errorMessage: "Choose a membership type" };

  it("labels the group and shows each option with its details", () => {
    const html = renderToStaticMarkup(<RadioGroup {...props} value={options[1]!.id} />);
    const groupLabel = /<span[^>]*class="ma-label"[^>]*id="([^"]+)"|<label[^>]*class="ma-label"[^>]*id="([^"]+)"/.exec(html);
    const labelId = groupLabel?.[1] ?? groupLabel?.[2];
    expect(labelId).toBeTruthy();
    expect(html).toMatch(new RegExp(`role="radiogroup"[^>]*aria-labelledby="${labelId}"|aria-labelledby="${labelId}"[^>]*role="radiogroup"`));
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toContain("$25.00 a year");
    expect(html).toMatch(/<input[^>]*value="family"[^>]*checked=""|<input[^>]*checked=""[^>]*value="family"/);
  });

  it("shows the error, with an icon, after the options", () => {
    const html = renderToStaticMarkup(<RadioGroup {...props} isInvalid />);
    expect(html.indexOf("Choose a membership type")).toBeGreaterThan(html.lastIndexOf('type="radio"'));
    expect(html).toMatch(/class="ma-error"[^>]*>.*<svg[^>]*ma-icon/);
    expect(html).toMatch(/aria-invalid="true"/);
  });
});
