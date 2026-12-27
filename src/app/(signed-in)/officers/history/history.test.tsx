import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PositionTerm } from "@/lib/positions";
import { groupHistory } from "./history";
import { OfficerHistoryView, type OfficerHistoryLabels } from "./OfficerHistoryView";

const labels: OfficerHistoryLabels = {
  holder: "Holder",
  start: "Start date",
  end: "End date",
  current: "Current",
  upcoming: "Upcoming",
  empty: "No position has had a holder yet.",
  positionEmpty: "No one has held this position yet.",
};
const today = "2026-06-01";

function term(positionName: string, personName: string, startDate: string, endDate: string | null): PositionTerm {
  return { termId: `${positionName}-${startDate}`, positionId: positionName, positionName, personId: personName, personName, startDate, endDate };
}

// positionHistory's order: position name, then start date.
const history = [
  term("President", "Alex Sample", "2023-01-01", "2025-01-01"),
  term("President", "Sam Example", "2025-01-01", null),
  term("Treasurer", "Jordan Sample", "2024-03-15", null),
];

describe("groupHistory", () => {
  it("groups terms by position in name order, newest term first, with dates in the medium style", () => {
    expect(groupHistory(history, today)).toEqual([
      {
        id: "President",
        name: "President",
        terms: [
          { id: "President-2025-01-01", holder: "Sam Example", start: "Jan 1, 2025", end: null, status: "current" },
          { id: "President-2023-01-01", holder: "Alex Sample", start: "Jan 1, 2023", end: "Jan 1, 2025", status: "past" },
        ],
      },
      { id: "Treasurer", name: "Treasurer", terms: [{ id: "Treasurer-2024-03-15", holder: "Jordan Sample", start: "Mar 15, 2024", end: null, status: "current" }] },
    ]);
  });

  it("marks terms by whether they cover today, as `can` counts holders: a future move keeps today's holder current", () => {
    const moved = [term("Secretary", "Alex Sample", "2026-01-01", "2026-07-01"), term("Secretary", "Sam Example", "2026-07-01", null)];
    expect(groupHistory(moved, today)[0]!.terms.map((t) => [t.holder, t.status])).toEqual([
      ["Sam Example", "upcoming"],
      ["Alex Sample", "current"],
    ]);
    // On the handover day the new holder is current and the old term is over.
    expect(groupHistory(moved, "2026-07-01")[0]!.terms.map((t) => t.status)).toEqual(["current", "past"]);
  });

  it("returns no positions for no terms", () => {
    expect(groupHistory([], today)).toEqual([]);
  });
});

describe("OfficerHistoryView", () => {
  it("shows a section and a named table per position, with a Current badge for the open term", () => {
    const html = renderToStaticMarkup(<OfficerHistoryView positions={groupHistory(history, today)} labels={labels} />);
    expect(html).toMatch(/<h2[^>]*>President<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Treasurer<\/h2>/);
    expect(html).toMatch(/role="region" aria-label="President"/);
    expect(html).toContain("<th scope=\"col\">Holder</th>");
    expect(html).toMatch(/role="region" aria-label="President" tabindex="0"/);
    expect(html).toMatch(/Sam Example<\/td><td>Jan 1, 2025<\/td><td><span[^>]*><span class="ma-badge ma-badge-success">.*?Current<\/span>/);
    expect(html).toMatch(/<td>Alex Sample<\/td><td>Jan 1, 2023<\/td><td><span[^>]*>Jan 1, 2025<\/span><\/td>/);
    expect(html.indexOf("Sam Example")).toBeLessThan(html.indexOf("Alex Sample"));
  });

  it("shows an end date with a Current badge for a term that ends later, and Upcoming for one that starts later", () => {
    const moved = [term("Secretary", "Alex Sample", "2026-01-01", "2026-07-01"), term("Secretary", "Sam Example", "2026-07-01", null)];
    const html = renderToStaticMarkup(<OfficerHistoryView positions={groupHistory(moved, today)} labels={labels} />);
    expect(html).toMatch(/Sam Example<\/td><td>Jul 1, 2026<\/td><td><span[^>]*><span class="ma-badge ma-badge-info">.*?Upcoming<\/span>/);
    expect(html).toMatch(/Alex Sample<\/td><td>Jan 1, 2026<\/td><td><span[^>]*>Jul 1, 2026<span class="ma-badge ma-badge-success">.*?Current<\/span>/);
  });

  it("shows the empty sentence when no position has had a holder", () => {
    const html = renderToStaticMarkup(<OfficerHistoryView positions={[]} labels={labels} />);
    expect(html).toContain(labels.empty);
    expect(html).not.toContain("<table");
  });
});
