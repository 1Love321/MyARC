import { describe, expect, it } from "vitest";
import { toTypeInput, type TypeFormValues } from "./form-values";

const valid: TypeFormValues = {
  name: " Full ",
  price: "24.00",
  renewalModel: "calendar_year",
  termMonths: "12",
  neverExpires: false,
  proration: "monthly",
  votes: true,
  householdAllowed: false,
  eligibilityNotes: "",
  approvalMode: "automatic",
};

describe("toTypeInput", () => {
  it("turns valid values into a checked MembershipTypeInput, with the name trimmed and the price in cents", () => {
    expect(toTypeInput(valid)).toEqual({
      input: { name: "Full", priceCents: 2400, termMonths: 12, renewalModel: "calendar_year", proration: "monthly", votes: true, eligibilityNotes: "", householdAllowed: false, approvalMode: "automatic" },
      problems: [],
    });
  });

  it("reports an unknown approval mode", () => {
    expect(toTypeInput({ ...valid, approvalMode: "sometimes" }).problems).toEqual([{ field: "approvalMode", code: "unknown" }]);
  });

  it("stores null months for a type that never expires, whatever the months field says", () => {
    expect(toTypeInput({ ...valid, neverExpires: true, termMonths: "abc" })).toMatchObject({ input: { termMonths: null }, problems: [] });
  });

  it("names every field it can't parse, and a rule the library finds broken", () => {
    expect(toTypeInput({ ...valid, name: "", price: "ten", termMonths: "1.5" }).problems).toEqual([
      { field: "priceCents", code: "notMoney" },
      { field: "termMonths", code: "notWhole" },
      { field: "name", code: "required" },
    ]);
  });

  it("reports the library's rules with their codes", () => {
    expect(toTypeInput({ ...valid, termMonths: "18" }).problems).toEqual([{ field: "termMonths", code: "wholeYears" }]);
    expect(toTypeInput({ ...valid, renewalModel: "anniversary" }).problems).toEqual([{ field: "proration", code: "anniversary" }]);
    expect(toTypeInput({ ...valid, price: "100000.01" }).problems).toEqual([{ field: "priceCents", code: "tooLarge" }]);
  });
});
