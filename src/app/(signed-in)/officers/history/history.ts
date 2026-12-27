import { formatCalendarDate } from "@/lib/format";
import type { PositionTerm } from "@/lib/positions";

/**
 * One row of a position's table, dates already formatted. A term is current when it covers
 * today (start on or before today, end after today or none), as `can` counts it; upcoming
 * when it starts after today; past otherwise.
 */
export type HistoryTerm = { id: string; holder: string; start: string; end: string | null; status: "current" | "upcoming" | "past" };
export type HistoryPosition = { id: string; name: string; terms: HistoryTerm[] };

function statusOf(term: PositionTerm, today: string): HistoryTerm["status"] {
  if (term.startDate > today) return "upcoming";
  return term.endDate === null || term.endDate > today ? "current" : "past";
}

/** Groups positionHistory's terms (position name, then start date) by position, newest term first. `today` is YYYY-MM-DD. */
export function groupHistory(terms: PositionTerm[], today: string): HistoryPosition[] {
  const positions = new Map<string, HistoryPosition>();
  for (const term of terms) {
    let group = positions.get(term.positionId);
    if (!group) positions.set(term.positionId, (group = { id: term.positionId, name: term.positionName, terms: [] }));
    group.terms.unshift({
      id: term.termId,
      holder: term.personName,
      start: formatCalendarDate(term.startDate),
      end: term.endDate === null ? null : formatCalendarDate(term.endDate),
      status: statusOf(term, today),
    });
  }
  return [...positions.values()];
}
