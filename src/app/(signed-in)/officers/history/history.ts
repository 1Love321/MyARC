import { formatCalendarDate } from "@/lib/format";
import type { PositionTerm } from "@/lib/positions";

/** One row of a position's table: dates already formatted; end is null for the current term. */
export type HistoryTerm = { id: string; holder: string; start: string; end: string | null };
export type HistoryPosition = { id: string; name: string; terms: HistoryTerm[] };

/** Groups positionHistory's terms (position name, then start date) by position, newest term first. */
export function groupHistory(terms: PositionTerm[]): HistoryPosition[] {
  const positions = new Map<string, HistoryPosition>();
  for (const term of terms) {
    let group = positions.get(term.positionId);
    if (!group) positions.set(term.positionId, (group = { id: term.positionId, name: term.positionName, terms: [] }));
    group.terms.unshift({
      id: term.termId,
      holder: term.personName,
      start: formatCalendarDate(term.startDate),
      end: term.endDate === null ? null : formatCalendarDate(term.endDate),
    });
  }
  return [...positions.values()];
}
