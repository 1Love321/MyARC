import { describe, expect, it } from "vitest";
import { ImportFileError } from "./import-file.ts";
import { checkPaymentRows, importCents, suggestPaymentMapping, type PaymentImportMapping } from "./import-payments.ts";

const TODAY = "2027-03-01";
const HEADER = ["Call", "Email", "Name", "Date", "Amount", "Fee", "For", "Ref"];
const MAPPING: PaymentImportMapping = {
  callSign: "Call",
  email: "Email",
  name: "Name",
  paidOn: "Date",
  amount: "Amount",
  fee: "Fee",
  purpose: "For",
  reference: "Ref",
};
const rows = (...lines: string[][]) => lines.map((cells, i) => ({ line: i + 2, cells }));
const check = (...lines: string[][]) => checkPaymentRows(HEADER, rows(...lines), MAPPING, TODAY);

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof ImportFileError) return error.code;
    throw error;
  }
  return undefined;
}

describe("suggestPaymentMapping", () => {
  it("matches usual column names, ignoring case and punctuation", () => {
    const header = ["Call Sign", "E-mail", "First Name", "Last Name", "Payment Date", "Gross", "Processing fee", "Paid for", "Transaction ID"];
    expect(suggestPaymentMapping(header)).toEqual({
      firstName: "First Name",
      lastName: "Last Name",
      email: "E-mail",
      callSign: "Call Sign",
      paidOn: "Payment Date",
      amount: "Gross",
      fee: "Processing fee",
      purpose: "Paid for",
      reference: "Transaction ID",
    });
  });

  it("prefers a full-name column to first and last names", () => {
    expect(suggestPaymentMapping(["Name", "First", "Last", "Date", "Paid"])).toEqual({ name: "Name", paidOn: "Date", amount: "Paid" });
    expect(suggestPaymentMapping(["Call", "Paid on", "Amount paid", "Ref"])).toEqual({ callSign: "Call", paidOn: "Paid on", amount: "Amount paid", reference: "Ref" });
  });
});

describe("importCents", () => {
  it("reads amounts as integer cents without floating point", () => {
    expect(importCents("25")).toBe(2500);
    expect(importCents("25.5")).toBe(2550);
    expect(importCents("25.05")).toBe(2505);
    expect(importCents("$1,234.56")).toBe(123456);
    expect(importCents("1234.56")).toBe(123456);
    expect(importCents(".75")).toBe(75);
    expect(importCents("0.1")! + importCents("0.2")!).toBe(30);
    expect(importCents("0")).toBe(0);
  });

  it("refuses anything else", () => {
    for (const text of ["", "25.001", "abc", "25 dollars", "1,23.00", "-5", "(5.00)", "1e3", "$", "12,3456"]) expect(importCents(text)).toBeNull();
  });
});

describe("checkPaymentRows", () => {
  it("returns each payment with its payer, date, cents and purpose", () => {
    const result = check(["n0call", "pat@example.org", "Pat Example", "3/4/2026", "$30.00", "1.17", "Dues", "A-1"], ["", "", "Sam Sample", "2026-05-01", "10", "", "", ""]);
    expect(result.problems).toEqual([]);
    expect(result.rows).toEqual([
      { line: 2, name: "Pat Example", email: "pat@example.org", callSign: "N0CALL", paidOn: "2026-03-04", amountCents: 3000, feeCents: 117, purpose: "renewal", reference: "A-1" },
      { line: 3, name: "Sam Sample", email: null, callSign: null, paidOn: "2026-05-01", amountCents: 1000, feeCents: 0, purpose: "other", reference: null },
    ]);
  });

  it("totals the file's amounts, fees and net to the cent", () => {
    const result = check(
      ["N0CALL", "", "", "2026-01-01", "0.10", "0.01", "", ""],
      ["W1AW", "", "", "2026-01-02", "0.20", "", "", ""],
      ["K1ABC", "", "", "2026-01-03", "1,000.07", "2.99", "Donation", ""],
    );
    expect(result.totals).toEqual({ rows: 3, amountCents: 100037, feeCents: 300, netCents: 99737 });
  });

  it("reports every problem by line", () => {
    const result = check(
      ["", "", "", "", "", "", "", ""],
      ["N0CALL!", "not-an-email", "", "2026-13-01", "ten", "x", "Raffle", ""],
      ["N0CALL", "", "", "2027-03-02", "0", "", "", "R1"],
      ["N0CALL", "", "", "2026-01-01", "-5.00", "", "", "R1"],
      ["N0CALL", "", "", "2026-01-01", "(5.00)", "", "", ""],
      ["N0CALL", "", "", "2026-01-01", "5.00", "6.00", "", ""],
      ["N0CALL", "", "", "2026-01-01", "$(5.00)", "1.00", "", "x".repeat(201)],
      ["N0CALL", "", "", "2026-01-01", "(abc)", "1.00", "", ""],
    );
    expect(result.problems).toEqual([
      { row: 2, field: "payer", code: "required" },
      { row: 2, field: "paidOn", code: "required" },
      { row: 2, field: "amount", code: "required" },
      { row: 3, field: "payer", code: "required" },
      { row: 3, field: "email", code: "invalid" },
      { row: 3, field: "callSign", code: "invalid" },
      { row: 3, field: "paidOn", code: "invalid" },
      { row: 3, field: "amount", code: "invalid" },
      { row: 3, field: "fee", code: "invalid" },
      { row: 3, field: "purpose", code: "unknown" },
      { row: 4, field: "paidOn", code: "future" },
      { row: 4, field: "amount", code: "zero" },
      { row: 5, field: "amount", code: "refund" },
      { row: 5, field: "reference", code: "repeated" },
      { row: 6, field: "amount", code: "refund" },
      { row: 7, field: "fee", code: "tooLarge" },
      { row: 8, field: "amount", code: "refund" },
      { row: 8, field: "reference", code: "tooLong" },
      { row: 9, field: "amount", code: "invalid" },
    ]);
    expect(result.rows[1]).toMatchObject({ email: null, callSign: null, paidOn: null, amountCents: null, feeCents: null, purpose: null });
    // Only row 7 has an amount and a fee that can both be read; rows 8 and 9 have a fee but no amount.
    expect(result.totals).toEqual({ rows: 8, amountCents: 500, feeCents: 600, netCents: -100 });
  });

  it("refuses a mapping without a payer, a date or an amount, or naming a missing column", () => {
    const run = (mapping: PaymentImportMapping) => errorCode(() => checkPaymentRows(HEADER, [], mapping, TODAY));
    const without = (...fields: (keyof PaymentImportMapping)[]) => Object.fromEntries(Object.entries(MAPPING).filter(([field]) => !fields.includes(field as keyof PaymentImportMapping)));
    expect(run(without("callSign", "email", "name"))).toBe("mapping");
    expect(run(without("paidOn"))).toBe("mapping");
    expect(run(without("amount"))).toBe("mapping");
    expect(run({ ...MAPPING, fee: "Nope" })).toBe("mapping");
    expect(run({ callSign: "Call", paidOn: "Date", amount: "Amount" })).toBeUndefined();
  });
});
