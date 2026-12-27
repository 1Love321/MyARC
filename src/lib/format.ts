import { defaultLocale } from "@/i18n/config";

// Every date and time is shown in the club's time zone, which callers pass in from the
// club's settings. Nothing here knows a club, so no club value is written into this file.
export type DateFormatOptions = { timeZone: string; locale?: string };

function dateTime(options: DateFormatOptions, style: Intl.DateTimeFormatOptions) {
  // Without a zone, Intl would quietly use the server's; a missing club setting must fail instead.
  if (!options.timeZone) throw new RangeError("A time zone is required");
  return new Intl.DateTimeFormat(options.locale ?? defaultLocale, { ...style, timeZone: options.timeZone });
}

/** "March 8, 2026" */
export function formatDate(value: Date, options: DateFormatOptions): string {
  return dateTime(options, { dateStyle: "long" }).format(value);
}

/**
 * "Jan 1, 2025" (the design system's date format) for a calendar date stored as YYYY-MM-DD,
 * such as a position term's start. It has no time, so it is formatted in UTC and never shifts a day.
 */
export function formatCalendarDate(value: string, options: { locale?: string } = {}): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new RangeError(`Not a calendar date: ${value}`);
  }
  return dateTime({ ...options, timeZone: "UTC" }, { dateStyle: "medium" }).format(parsed);
}

/** "2:30 AM" */
export function formatTime(value: Date, options: DateFormatOptions): string {
  return dateTime(options, { timeStyle: "short" }).format(value);
}

/** "March 8, 2026 at 2:30 AM" */
export function formatDateTime(value: Date, options: DateFormatOptions): string {
  return dateTime(options, { dateStyle: "long", timeStyle: "short" }).format(value);
}

export type MoneyFormatOptions = { currency?: string; locale?: string };

/** Money is stored as integer cents; 2500 becomes "$25.00". */
export function formatMoney(cents: number, options: MoneyFormatOptions = {}): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError(`Money must be a whole number of cents, got ${cents}`);
  const whole = Math.abs(cents);
  // Build the decimal as text so large amounts don't pick up floating-point errors.
  const amount = `${cents < 0 ? "-" : ""}${Math.trunc(whole / 100)}.${String(whole % 100).padStart(2, "0")}`;
  return new Intl.NumberFormat(options.locale ?? defaultLocale, {
    style: "currency",
    currency: options.currency ?? "USD",
  }).format(amount as `${number}`);
}
