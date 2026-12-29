// Term rules (P1-01, docs/specs/membership-types.md): when a term starts and expires and what
// it costs, for a join date. termFor and clubDate are pure; termForClub reads the club's
// fiscal year start and time zone from settings inside the caller's withClub transaction.
import type { ClubTransaction } from "@/db";
import type { PRORATION_RULES, RENEWAL_MODELS } from "@/db";
import { readSetting } from "@/lib/settings";

export type RenewalModel = (typeof RENEWAL_MODELS)[number];
export type Proration = (typeof PRORATION_RULES)[number];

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

/** The term for joining at instant (now by default), on the club's date, with the club's fiscal year start. */
export async function termForClub(tx: ClubTransaction, clubId: string, rules: TermRules, instant: Date = new Date()): Promise<Term> {
  const timeZone = await readSetting(tx, clubId, "club.timeZone");
  const fiscalYearStart = await readSetting(tx, clubId, "club.fiscalYearStart");
  return termFor(rules, clubDate(instant, timeZone), fiscalYearStart);
}
