import { describe, expect, it } from "vitest";
import { checkRows, ImportFileError, parseCsv, suggestMapping, type ImportMapping } from "./import-file.ts";

const TODAY = "2027-03-01";

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof ImportFileError) return error.code;
    throw error;
  }
  return undefined;
}

describe("parseCsv", () => {
  it("reads quoted cells, doubled quotes, line breaks in quotes, CRLF and a byte order mark", () => {
    const text = '\uFEFFName,Notes\r\n"Doe, Jane","said ""hi""\r\nthen left"\r\n\r\n  Pat Example  ,plain\n';
    expect(parseCsv(text)).toEqual({
      header: ["Name", "Notes"],
      rows: [
        { line: 2, cells: ["Doe, Jane", 'said "hi"\r\nthen left'] },
        { line: 5, cells: ["Pat Example", "plain"] },
      ],
    });
  });

  it("refuses an empty file, an unclosed quote, repeated column names and too many rows", () => {
    expect(errorCode(() => parseCsv(" \r\n"))).toBe("empty");
    expect(errorCode(() => parseCsv('Name\n"open'))).toBe("unclosedQuote");
    expect(errorCode(() => parseCsv("Name,name\nA,B"))).toBe("duplicateHeader");
    expect(errorCode(() => parseCsv("Name\n" + "A\n".repeat(5001)))).toBe("tooManyRows");
    expect(parseCsv("Name\n" + "A\n".repeat(5000)).rows).toHaveLength(5000);
  });

  it("names the line an unclosed quote opens on, counting line breaks inside earlier quotes", () => {
    let line: number | undefined;
    try {
      parseCsv('Name,Notes\nA,"two\nlines"\nB,"never closed\nC,x');
    } catch (error) {
      line = (error as ImportFileError).line;
    }
    expect(line).toBe(4);
  });
});

describe("suggestMapping", () => {
  it("matches usual column names, ignoring case and punctuation", () => {
    const header = ["Full Name", "E-mail", "CALL_SIGN", "Class", "Member Type", "Join Date", "Expires", "ARRL", "Family ID"];
    expect(suggestMapping(header)).toEqual({
      name: "Full Name",
      email: "E-mail",
      callSign: "CALL_SIGN",
      licenseClass: "Class",
      membershipType: "Member Type",
      startDate: "Join Date",
      endDate: "Expires",
      arrlMember: "ARRL",
      household: "Family ID",
    });
  });

  it("joins first and last name columns when there is no full name", () => {
    expect(suggestMapping(["First Name", "Last Name", "Call"])).toEqual({
      firstName: "First Name",
      lastName: "Last Name",
      callSign: "Call",
    });
  });
});

describe("checkRows", () => {
  const header = ["Name", "Email", "Call", "Class", "Lic Exp", "ARRL", "ARRL Exp", "Type", "Start", "End", "Status", "Family", "Role"];
  const mapping: ImportMapping = {
    name: "Name",
    email: "Email",
    callSign: "Call",
    licenseClass: "Class",
    licenseExpiresOn: "Lic Exp",
    arrlMember: "ARRL",
    arrlExpiresOn: "ARRL Exp",
    membershipType: "Type",
    startDate: "Start",
    endDate: "End",
    status: "Status",
    household: "Family",
    householdRule: "Role",
  };
  const rows = (...cells: string[][]) => cells.map((row, i) => ({ line: i + 2, cells: row }));

  it("turns a good row into import values", () => {
    const result = checkRows(
      header,
      rows(["Pat Example", "pat@example.org", " n0call ", "Extra", "3/9/2031", "Yes", "2027-12-31", "Family", "2027-01-01", "12/31/2027", "", "F1", "Primary"]),
      mapping,
      TODAY,
    );
    expect(result.problems).toEqual([]);
    expect(result.rows).toEqual([
      {
        line: 2,
        name: "Pat Example",
        email: "pat@example.org",
        callSign: "N0CALL",
        licenseClass: "E",
        licenseExpiresOn: "2031-03-09",
        arrlMember: true,
        arrlExpiresOn: "2027-12-31",
        membershipType: "Family",
        term: {
          membershipType: "Family",
          startDate: "2027-01-01",
          endDate: "2027-12-31",
          status: "active",
        },
        household: { key: "F1", rule: null },
      },
    ]);
  });

  it("joins first and last names and works out a lapsed status from the expiry", () => {
    const result = checkRows(
      ["First", "Last", "Type", "Start", "End"],
      rows(["Sam", "Sample", "Individual", "2025-01-01", "2025-12-31"]),
      {
        firstName: "First",
        lastName: "Last",
        membershipType: "Type",
        startDate: "Start",
        endDate: "End",
      },
      TODAY,
    );
    expect(result.rows[0]).toMatchObject({
      name: "Sam Sample",
      term: { status: "lapsed", endDate: "2025-12-31" },
      household: null,
    });
  });

  it("lists every problem by line", () => {
    const blank = Array<string>(13).fill("");
    const row = (changes: Record<number, string>) => blank.map((cell, i) => changes[i] ?? cell);
    const result = checkRows(
      header,
      rows(
        row({}),
        row({
          0: "A",
          1: "a@",
          2: "N0",
          3: "Wizard",
          4: "31/12/2027",
          5: "maybe",
        }),
        row({ 0: "B", 6: "2027-01-01", 9: "2027-12-31" }),
        row({ 0: "C", 7: "Individual", 8: "2027-02-30", 10: "Gone" }),
        row({
          0: "D",
          7: "Individual",
          8: "2027-06-01",
          9: "2027-01-01",
          12: "Child",
        }),
        row({ 0: "E", 1: "e@example.org", 2: "N0CALL" }),
        row({ 0: "F", 1: "E@EXAMPLE.ORG", 2: "n0call" }),
      ),
      mapping,
      TODAY,
    );
    expect(result.problems).toEqual([
      { row: 2, field: "name", code: "required" },
      { row: 3, field: "email", code: "invalid" },
      { row: 3, field: "callSign", code: "invalid" },
      { row: 3, field: "licenseClass", code: "unknown" },
      { row: 3, field: "licenseExpiresOn", code: "invalid" },
      { row: 3, field: "arrlMember", code: "invalid" },
      { row: 4, field: "arrlExpiresOn", code: "notMember" },
      { row: 4, field: "membershipType", code: "required" },
      { row: 5, field: "startDate", code: "invalid" },
      { row: 5, field: "status", code: "unknown" },
      { row: 6, field: "endDate", code: "beforeStart" },
      { row: 6, field: "household", code: "required" },
      { row: 8, field: "email", code: "repeated" },
      { row: 8, field: "callSign", code: "repeated" },
    ]);
  });

  it("asks for one primary member per household, and the primary's type for the others", () => {
    const result = checkRows(
      ["Name", "Type", "Start", "Family", "Role"],
      rows(
        ["A", "Family", "2027-01-01", "F1", ""],
        ["B", "Individual", "2027-01-01", "F1", "Spouse"],
        ["C", "Family", "2027-01-01", "F2", "Child"],
        ["D", "Family", "2027-01-01", "F3", "primary"],
        ["E", "Family", "2027-01-01", "F3", "Primary"],
        ["F", " family", "2027-01-01", "F1", "Child"],
      ),
      {
        name: "Name",
        membershipType: "Type",
        startDate: "Start",
        household: "Family",
        householdRule: "Role",
      },
      TODAY,
    );
    expect(result.problems).toEqual([
      { row: 3, field: "membershipType", code: "household" },
      { row: 4, field: "household", code: "primary" },
      { row: 5, field: "household", code: "primary" },
      { row: 6, field: "household", code: "primary" },
    ]);
    expect(result.rows[1]!.household).toEqual({ key: "F1", rule: "Spouse" });
  });

  it("refuses a mapping without a name, with a column the file doesn't have, or with a column with no name", () => {
    expect(errorCode(() => checkRows(["Email"], [], { email: "Email" }, TODAY))).toBe("mapping");
    expect(errorCode(() => checkRows(["Name"], [], { name: "Full name" }, TODAY))).toBe("mapping");
    expect(errorCode(() => checkRows(["Name", "", ""], [], { name: "Name", email: "" }, TODAY))).toBe("mapping");
  });

  it("asks for a start date, reports an unknown status without a type, and empties refused values", () => {
    const result = checkRows(
      ["Name", "Email", "Call", "Type", "Start", "End", "Status"],
      rows(
        ["A", "a@example.org", "N0CALL", "Individual", "", "", ""],
        ["B", "A@example.org", "N0CALL", "Individual", "2027-06-01", "2027-01-01", ""],
        ["C", "", "", "", "", "", "Gone"],
        ["D", "", "", "Individual", "2020-01-01", "", ""],
      ),
      { name: "Name", email: "Email", callSign: "Call", membershipType: "Type", startDate: "Start", endDate: "End", status: "Status" },
      TODAY,
    );
    expect(result.problems).toEqual([
      { row: 2, field: "startDate", code: "required" },
      { row: 3, field: "email", code: "repeated" },
      { row: 3, field: "callSign", code: "repeated" },
      { row: 3, field: "endDate", code: "beforeStart" },
      { row: 4, field: "membershipType", code: "required" },
      { row: 4, field: "status", code: "unknown" },
    ]);
    expect(result.rows[1]).toMatchObject({ email: null, callSign: null, term: { endDate: null } });
    // No expiry and no status: planImport works out both.
    expect(result.rows[3]!.term).toEqual({ membershipType: "Individual", startDate: "2020-01-01", endDate: null, status: null });
  });

  it("refuses a repeated name only when neither row has an email or call sign", () => {
    const result = checkRows(
      ["Name", "Email"],
      rows(["Sam Sample", ""], ["sam sample", ""], ["Sam Sample", "sam@example.org"]),
      { name: "Name", email: "Email" },
      TODAY,
    );
    expect(result.problems).toEqual([{ row: 3, field: "name", code: "repeated" }]);
  });

  it("asks for a membership type on every household row", () => {
    const result = checkRows(["Name", "Family"], rows(["A", "F1"]), { name: "Name", household: "Family" }, TODAY);
    expect(result.problems).toEqual([{ row: 2, field: "membershipType", code: "required" }]);
  });
});
