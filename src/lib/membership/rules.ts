// The pure membership rules (P1-01, docs/specs/membership-types.md): the term rules, which work out
// when a term starts and expires and what it costs for a join date, and the checks a membership type
// must pass. No database imports, so the type form's preview in the browser uses the same rules.
import { APPROVAL_MODES, PRORATION_RULES, RENEWAL_MODELS } from "../../db/schema/membership-values.ts";

export type RenewalModel = (typeof RENEWAL_MODELS)[number];
export type Proration = (typeof PRORATION_RULES)[number];
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** The parts of a membership type the term rules need. termMonths null: the term never expires. */
export type TermRules = {
  termMonths: number | null;
  renewalModel: RenewalModel;
  proration: Proration;
  priceCents: number;
};

/** A term's dates (YYYY-MM-DD) and price. end is the expiry date, the last day covered; null if it never expires. */
export type Term = { start: string; end: string | null; priceCents: number };

type Ymd = { year: number; month: number; day: number };

function parseDate(value: string): Ymd {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ymd = match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
  if (!ymd || ymd.month < 1 || ymd.month > 12 || ymd.day < 1 || ymd.day > daysIn(ymd.year, ymd.month)) {
    throw new RangeError(`Not a calendar date (YYYY-MM-DD): ${value}`);
  }
  return ymd;
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function format({ year, month, day }: Ymd): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The first day of the month `months` after (year, month). */
function addMonths(year: number, month: number, months: number): Ymd {
  const index = year * 12 + (month - 1) + months;
  return { year: Math.floor(index / 12), month: (index % 12) + 1, day: 1 };
}

function dayBefore({ year, month, day }: Ymd): Ymd {
  if (day > 1) return { year, month, day: day - 1 };
  const previous = addMonths(year, month, -1);
  return { ...previous, day: daysIn(previous.year, previous.month) };
}

/** Whole months from (from) up to but not including (to), both first days of a month. */
function monthsBetween(from: Ymd, to: Ymd): number {
  return to.year * 12 + to.month - (from.year * 12 + from.month);
}

/**
 * The term for someone joining on joinDate (YYYY-MM-DD) under rules, with the club's fiscal
 * year starting on the first day of month fiscalYearStart (1 to 12). Throws RangeError for a
 * date that isn't a calendar date or a month outside 1 to 12.
 */
export function termFor(rules: TermRules, joinDate: string, fiscalYearStart: number): Term {
  const join = parseDate(joinDate);
  if (!Number.isInteger(fiscalYearStart) || fiscalYearStart < 1 || fiscalYearStart > 12) {
    throw new RangeError(`The fiscal year start must be a month from 1 to 12: ${fiscalYearStart}`);
  }
  const { termMonths, priceCents } = rules;
  if (termMonths === null) return { start: joinDate, end: null, priceCents };

  if (rules.renewalModel === "anniversary") {
    // The next term starts on the same day termMonths later, or the 1st of the month after if that day doesn't exist.
    const target = addMonths(join.year, join.month, termMonths);
    const next = join.day <= daysIn(target.year, target.month) ? { ...target, day: join.day } : addMonths(target.year, target.month, 1);
    return { start: joinDate, end: format(dayBefore(next)), priceCents };
  }

  const firstMonth = rules.renewalModel === "calendar_year" ? 1 : fiscalYearStart;
  const startYear = join.month >= firstMonth ? join.year : join.year - 1;
  const start: Ymd = { year: startYear, month: firstMonth, day: 1 };
  const next = addMonths(startYear, firstMonth, termMonths);
  const term = { start: format(start), end: format(dayBefore(next)) };
  if (rules.proration === "none") return { ...term, priceCents };

  // The join month counts as a whole month. Integer maths, rounded half up: no floating-point cents.
  const monthsLeft = monthsBetween({ ...join, day: 1 }, next);
  return { ...term, priceCents: Math.floor((2 * priceCents * monthsLeft + termMonths) / (2 * termMonths)) };
}

/** The calendar date (YYYY-MM-DD) at instant in an IANA time zone. */
export function clubDate(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** What the club sets on a membership type. */
export type MembershipTypeInput = {
  name: string;
  priceCents: number;
  /** 1 to 120, a whole number of years unless the renewal model is anniversary; null never expires. */
  termMonths: number | null;
  renewalModel: RenewalModel;
  proration: Proration;
  votes: boolean;
  eligibilityNotes: string;
  householdAllowed: boolean;
  /** Manual (an approver decides) or automatic once complete and paid; manual when left out (docs/specs/approvals.md). */
  approvalMode?: ApprovalMode;
};

export const FIELDS = ["name", "priceCents", "termMonths", "renewalModel", "proration", "votes", "eligibilityNotes", "householdAllowed", "approvalMode"] as const;
export type MembershipTypeField = (typeof FIELDS)[number] | "id";

/**
 * Input that breaks a rule, or a type that isn't in the club or is retired. field and code
 * name the problem so a screen can show its own message next to the field; the message is for logs.
 */
export class MembershipTypeError extends Error {
  override name = "MembershipTypeError";
  // Plain fields, not constructor parameter properties, so the worker can run this file as is.
  readonly field: MembershipTypeField;
  readonly code: string;
  constructor(field: MembershipTypeField, code: string, message: string) {
    super(message);
    this.field = field;
    this.code = code;
  }
}

export const MAX_NAME_LENGTH = 100;
export const MAX_NOTES_LENGTH = 2000;
export const MAX_PRICE_CENTS = 10_000_000;

export function fail(field: MembershipTypeField, code: string, message: string): never {
  throw new MembershipTypeError(field, code, message);
}

/** Checks a whole type and returns it with the name trimmed; throws MembershipTypeError naming the first field that breaks a rule. */
export function checkMembershipType(input: MembershipTypeInput): MembershipTypeInput {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) fail("name", "required", "A name is required");
  if (name.length > MAX_NAME_LENGTH) fail("name", "tooLong", `The name is longer than ${MAX_NAME_LENGTH} characters`);
  const { priceCents, termMonths, renewalModel, proration } = input;
  if (!Number.isInteger(priceCents)) fail("priceCents", "notWholeCents", "The price must be a whole number of cents");
  if (priceCents < 0) fail("priceCents", "negative", "The price can't be negative");
  if (priceCents > MAX_PRICE_CENTS) fail("priceCents", "tooLarge", "The price is too large");
  if (!RENEWAL_MODELS.includes(renewalModel)) fail("renewalModel", "unknown", "Unknown renewal model");
  if (!PRORATION_RULES.includes(proration)) fail("proration", "unknown", "Unknown proration rule");
  if (termMonths !== null) {
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120) fail("termMonths", "outOfRange", "The term must be 1 to 120 months");
    if (renewalModel !== "anniversary" && termMonths % 12 !== 0) fail("termMonths", "wholeYears", "A calendar or fiscal year term must be whole years");
  }
  if (renewalModel === "anniversary" && proration !== "none") fail("proration", "anniversary", "Anniversary terms are not prorated");
  if (typeof input.eligibilityNotes !== "string" || input.eligibilityNotes.length > MAX_NOTES_LENGTH) {
    fail("eligibilityNotes", "tooLong", `The eligibility notes are longer than ${MAX_NOTES_LENGTH} characters`);
  }
  if (typeof input.votes !== "boolean") fail("votes", "required", "Voting rights must be yes or no");
  if (typeof input.householdAllowed !== "boolean") fail("householdAllowed", "required", "Household members must be yes or no");
  // Left out, a new type gets the column's default (manual) and a changed one keeps its mode.
  if (input.approvalMode !== undefined && !APPROVAL_MODES.includes(input.approvalMode)) fail("approvalMode", "unknown", "Unknown approval mode");
  return { ...pick(input), name };
}

export function pick(row: MembershipTypeInput): MembershipTypeInput {
  return Object.fromEntries(FIELDS.map((field) => [field, row[field]])) as MembershipTypeInput;
}
