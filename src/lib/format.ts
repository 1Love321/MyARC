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
