// Reading and checking a member import file (P1-21, docs/specs/member-import.md, part 1). Pure
// functions: no database. planImport (part 2) adds the checks that need the club's data.
import type { LicenseClass } from "./record.ts";
import type { TermStatus } from "./members.ts";

/** What a column can be matched to, in the order the wizard and the problems list show them. */
export const IMPORT_FIELDS = [
  "name",
  "firstName",
  "lastName",
  "email",
  "callSign",
  "licenseClass",
  "licenseExpiresOn",
  "arrlMember",
  "arrlExpiresOn",
  "membershipType",
  "startDate",
  "endDate",
  "status",
  "household",
  "householdRule",
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];
/** The header of the column matched to each field; fields left out are not in the file. */
export type ImportMapping = Partial<Record<ImportField, string>>;
export type ImportProblem = { row: number; field: ImportField; code: string };
export type ImportRow = {
  line: number;
  name: string;
  email: string | null;
  callSign: string | null;
  licenseClass: LicenseClass | null;
  licenseExpiresOn: string | null;
  arrlMember: boolean;
  arrlExpiresOn: string | null;
  /** The membership type as written, kept even when the term is refused, so planImport can check it too. */
  membershipType: string | null;
  term: {
    membershipType: string;
    startDate: string;
    endDate: string | null;
    /** Null: no status or expiry in the file; planImport works it out. */
    status: TermStatus | null;
  } | null;
  household: { key: string; rule: string | null } | null;
};

export const MAX_IMPORT_ROWS = 5000;

/** A file or mapping that can't be read at all; code names why. */
export class ImportFileError extends Error {
  override name = "ImportFileError";
  // Plain fields, not constructor parameter properties, so the worker can run this file as is.
  readonly code: "empty" | "unclosedQuote" | "duplicateHeader" | "tooManyRows" | "tooBig" | "notCsv" | "mapping";
  readonly line: number | undefined;
  constructor(code: ImportFileError["code"], message: string, line?: number) {
    super(message);
    this.code = code;
    this.line = line;
  }
}

/** RFC 4180 CSV: the header and each non-blank row with its line number, cells trimmed. */
export function parseCsv(text: string): {
  header: string[];
  rows: { line: number; cells: string[] }[];
} {
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;
  const endCell = () => {
    cells.push(cell.trim());
    cell = "";
  };
  const endRecord = () => {
    endCell();
    if (cells.some((c) => c !== "")) records.push({ line: recordLine, cells });
    cells = [];
  };
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      quoteLine = line;
      cell = "";
    } else if (ch === ",") endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else cell += ch;
  }
  if (quoted) throw new ImportFileError("unclosedQuote", `A quote opened on line ${quoteLine} is never closed`, quoteLine);
  endRecord();
  const [first, ...rows] = records;
  if (!first) throw new ImportFileError("empty", "The file has no header row");
  const seen = new Set<string>();
  for (const name of first.cells) {
    const key = name.toLowerCase();
    if (key && seen.has(key)) throw new ImportFileError("duplicateHeader", `Two columns are named "${name}"`);
    seen.add(key);
  }
  if (rows.length > MAX_IMPORT_ROWS) throw new ImportFileError("tooManyRows", `The file has more than ${MAX_IMPORT_ROWS} rows`);
  return { header: first.cells, rows };
}

// Usual column names for each field, compared without case, spaces, _, - or ".".
const USUAL_NAMES: Record<ImportField, string[]> = {
  name: ["name", "fullname", "membername"],
  firstName: ["firstname", "first", "givenname"],
  lastName: ["lastname", "last", "surname", "familyname"],
  email: ["email", "emailaddress"],
  callSign: ["callsign", "call"],
  licenseClass: ["licenseclass", "licenceclass", "class"],
  licenseExpiresOn: ["licenseexpires", "licenseexpiry", "licenseexpiration", "licenseexpirationdate", "licexp"],
  arrlMember: ["arrlmember", "arrl"],
  arrlExpiresOn: ["arrlexpires", "arrlexpiry", "arrlexpiration", "arrlexp"],
  membershipType: ["membershiptype", "membertype", "type"],
  startDate: ["startdate", "start", "joindate", "joined", "termstart"],
  endDate: ["expirydate", "expirationdate", "expires", "expiry", "expiration", "enddate", "end", "termend"],
  status: ["status", "memberstatus"],
  household: ["household", "householdid", "family", "familyid"],
  householdRule: ["householdrule", "householdrole", "relationship", "role"],
};

/** A column name compared without case, spaces, _, - or ".". */
export const normal = (name: string) => name.toLowerCase().replace(/[\s_.-]/g, "");

/** A first guess at the matching from the file's column names. */
export function suggestMapping(header: string[]): ImportMapping {
  const mapping: ImportMapping = {};
  const used = new Set<string>();
  for (const field of IMPORT_FIELDS) {
    if ((field === "firstName" || field === "lastName") && mapping.name) continue;
    const column = header.find((h) => !used.has(h) && USUAL_NAMES[field].includes(normal(h)));
    if (column) {
      mapping[field] = column;
      used.add(column);
    }
  }
  return mapping;
}

// Class names and codes, as written without spaces, for each FCC class code.
const LICENSE_NAMES = new Map<string, LicenseClass>(
  Object.entries({ T: "t technician tech", G: "g general", E: "e extra amateurextra", A: "a advanced", N: "n novice", P: "p technicianplus techplus" }).flatMap(
    ([code, names]) => names.split(" ").map((name) => [name, code as LicenseClass] as const),
  ),
);
const STATUS_NAMES = new Map<string, TermStatus>(
  Object.entries({ active: "active current", grace: "grace", lapsed: "lapsed expired", cancelled: "cancelled canceled", pending: "pending" }).flatMap(
    ([status, names]) => names.split(" ").map((name) => [name, status as TermStatus] as const),
  ),
);
const YES = new Set(["yes", "y", "true", "1", "x"]);
const NO = new Set(["", "no", "n", "false", "0"]);
export const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** YYYY-MM-DD or M/D/YYYY as YYYY-MM-DD; null when it isn't a calendar date. */
export function importDate(text: string): string | null {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = us ? `${us[3]}-${us[1]!.padStart(2, "0")}-${us[2]!.padStart(2, "0")}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

/**
 * Each row as import values, and every problem the file alone shows, by line. `today` is the
 * club's date (YYYY-MM-DD), used to work out a missing status from the expiry date.
 */
export function checkRows(
  header: string[],
  rows: { line: number; cells: string[] }[],
  mapping: ImportMapping,
  today: string,
): { rows: ImportRow[]; problems: ImportProblem[] } {
  const index: Partial<Record<ImportField, number>> = {};
  for (const [field, column] of Object.entries(mapping) as [ImportField, string][]) {
    // A column with no name can't be told apart from another, so it can't be matched.
    const at = column ? header.indexOf(column) : -1;
    if (at < 0) throw new ImportFileError("mapping", `The file has no column "${column}"`);
    index[field] = at;
  }
  if (index.name === undefined && index.firstName === undefined && index.lastName === undefined) {
    throw new ImportFileError("mapping", "Match a column to Name");
  }
  const problems: ImportProblem[] = [];
  const seenEmail = new Set<string>();
  const seenCall = new Set<string>();
  const seenName = new Set<string>();
  const out = rows.map(({ line, cells }): ImportRow => {
    const get = (field: ImportField) => (index[field] === undefined ? "" : (cells[index[field]] ?? "").trim());
    const problem = (field: ImportField, code: string) => problems.push({ row: line, field, code });
    const date = (field: ImportField) => {
      const text = get(field);
      const value = text ? importDate(text) : null;
      if (text && !value) problem(field, "invalid");
      return value;
    };

    const name = get("name") || [get("firstName"), get("lastName")].filter(Boolean).join(" ");
    if (!name) problem("name", "required");
    let email: string | null = get("email") || null;
    if (email && !EMAIL.test(email)) {
      problem("email", "invalid");
      email = null;
    } else if (email && seenEmail.has(email.toLowerCase())) {
      problem("email", "repeated");
      email = null;
    } else if (email) seenEmail.add(email.toLowerCase());
    let callSign: string | null = get("callSign").toUpperCase() || null;
    if (callSign && !CALL_SIGN.test(callSign)) {
      problem("callSign", "invalid");
      callSign = null;
    } else if (callSign && seenCall.has(callSign)) {
      problem("callSign", "repeated");
      callSign = null;
    } else if (callSign) seenCall.add(callSign);
    // With neither email nor call sign, the name is all that tells two people apart.
    if (name && !email && !callSign) {
      if (seenName.has(name.toLowerCase())) problem("name", "repeated");
      seenName.add(name.toLowerCase());
    }
    const classText = normal(get("licenseClass"));
    const licenseClass = classText ? (LICENSE_NAMES.get(classText) ?? null) : null;
    if (classText && !licenseClass) problem("licenseClass", "unknown");
    const licenseExpiresOn = date("licenseExpiresOn");
    const arrlText = get("arrlMember").toLowerCase();
    if (!YES.has(arrlText) && !NO.has(arrlText)) problem("arrlMember", "invalid");
    const arrlMember = YES.has(arrlText);
    const arrlExpiresOn = date("arrlExpiresOn");
    if (arrlExpiresOn && !arrlMember) problem("arrlExpiresOn", "notMember");

    const membershipType = get("membershipType");
    const startText = get("startDate");
    const key = get("household");
    if (!membershipType && (startText || get("endDate") || get("status") || key)) problem("membershipType", "required");
    if (membershipType && !startText) problem("startDate", "required");
    const startDate = date("startDate");
    let endDate = date("endDate");
    if (startDate && endDate && endDate < startDate) {
      problem("endDate", "beforeStart");
      endDate = null;
    }
    // With no status and no expiry, planImport works out the expiry with termFor and then the status.
    const statusText = get("status").toLowerCase();
    const status = statusText ? STATUS_NAMES.get(statusText) : endDate ? (endDate < today ? "lapsed" : "active") : null;
    if (status === undefined) problem("status", "unknown");
    const term = membershipType && startDate && status !== undefined ? { membershipType, startDate, endDate, status } : null;

    const ruleText = get("householdRule");
    if (ruleText && !key) problem("household", "required");
    const household = key
      ? {
          key,
          rule: ruleText && ruleText.toLowerCase() !== "primary" ? ruleText : null,
        }
      : null;
    return {
      line,
      name,
      email,
      callSign,
      licenseClass,
      licenseExpiresOn,
      arrlMember,
      arrlExpiresOn: arrlMember ? arrlExpiresOn : null,
      membershipType: membershipType || null,
      term,
      household,
    };
  });

  // Each household needs one primary member; its type is the primary's, and every member's term is of it.
  const households = new Map<string, ImportRow[]>();
  for (const row of out) if (row.household) households.set(row.household.key, [...(households.get(row.household.key) ?? []), row]);
  for (const members of households.values()) {
    const primaries = members.filter((row) => row.household!.rule === null);
    if (primaries.length !== 1) {
      for (const row of members) problems.push({ row: row.line, field: "household", code: "primary" });
      continue;
    }
    // Type names are matched without case, as planImport matches them to the club's types.
    const type = primaries[0]!.term?.membershipType.toLowerCase();
    for (const row of members) {
      if (row.term && type && row.term.membershipType.toLowerCase() !== type)
        problems.push({
          row: row.line,
          field: "membershipType",
          code: "household",
        });
    }
  }
  const order = (field: ImportField) => IMPORT_FIELDS.indexOf(field);
  problems.sort((a, b) => a.row - b.row || order(a.field) - order(b.field));
  return { rows: out, problems };
}
