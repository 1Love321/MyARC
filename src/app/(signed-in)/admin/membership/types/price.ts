// The type form's price field: dollars as typed ("25", "$1,234.50") to integer cents and back.
// Digits only, never floating point, so no cent is lost on the way to the ledger.

const MONEY = /^\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** Integer cents for a price typed in dollars, or null if it isn't money (a minus sign, more than two decimals, other text). */
export function parsePrice(text: string): number | null {
  const match = MONEY.exec(text.trim());
  if (!match) return null;
  const dollars = Number(match[1]!.replaceAll(",", ""));
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  const total = dollars * 100 + cents;
  return Number.isSafeInteger(total) ? total : null;
}

/** "25.00" for 2500 cents: the price as the field shows it. */
export function centsToText(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
