import { describe, expect, it } from "vitest";
import { centsToText, parsePrice } from "./price";

describe("parsePrice", () => {
  it.each([
    ["25", 2500],
    ["25.5", 2550],
    ["25.05", 2505],
    ["0", 0],
    [" $1,234.50 ", 123450],
    ["$0.99", 99],
    ["100000", 10_000_000],
  ])("reads %j as %i cents", (text, cents) => expect(parsePrice(text)).toBe(cents));

  it.each(["", "abc", "-5", "25.001", "25.", ".5", "1,23", "$", "2 5", "1e3", "12,34.00"])("refuses %j", (text) => expect(parsePrice(text)).toBeNull());
});

describe("centsToText", () => {
  it("writes cents as dollars with two decimals and no symbol", () => {
    expect(centsToText(2500)).toBe("25.00");
    expect(centsToText(99)).toBe("0.99");
    expect(centsToText(0)).toBe("0.00");
  });
});
