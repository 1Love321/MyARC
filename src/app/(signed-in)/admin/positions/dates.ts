import { formatDate } from "@/lib/format";

/** A position term date (YYYY-MM-DD) as "January 1, 2027". Calendar dates have no zone, so UTC keeps the chosen day. */
export const showDate = (date: string) => formatDate(new Date(`${date}T00:00:00Z`), { timeZone: "UTC" });

/** The calendar day before a YYYY-MM-DD date: the last day of a term that ends on `date`. */
export const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
