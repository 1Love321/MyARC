import { formatDate } from "@/lib/format";

/** A position term date (YYYY-MM-DD) as "January 1, 2027". Calendar dates have no zone, so UTC keeps the chosen day. */
export const showDate = (date: string) => formatDate(new Date(`${date}T00:00:00Z`), { timeZone: "UTC" });
