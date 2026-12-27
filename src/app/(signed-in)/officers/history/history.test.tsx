import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PositionTerm } from "@/lib/positions";
import { groupHistory } from "./history";
import { OfficerHistoryView, type OfficerHistoryLabels } from "./OfficerHistoryView";

const labels: OfficerHistoryLabels = { holder: "Holder", start: "Start date", end: "End date", current: "Current", empty: "No position has had a holder yet." };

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
  it("groups terms by position in name order, newest term first, with dates in the long style", () => {
    expect(groupHistory(history)).toEqual([
      {
        id: "President",
        name: "President",
        terms: [
          { id: "President-2025-01-01", holder: "Sam Example", start: "January 1, 2025", end: null },
          { id: "President-2023-01-01", holder: "Alex Sample", start: "January 1, 2023", end: "January 1, 2025" },
        ],
      },
      { id: "Treasurer", name: "Treasurer", terms: [{ id: "Treasurer-2024-03-15", holder: "Jordan Sample", start: "March 15, 2024", end: null }] },
    ]);
  });

  it("returns no positions for no terms", () => {
    expect(groupHistory([])).toEqual([]);
  });
});

describe("OfficerHistoryView", () => {
  it("shows a section and a named table per position, with a Current badge for the open term", () => {
    const html = renderToStaticMarkup(<OfficerHistoryView positions={groupHistory(history)} labels={labels} />);
    expect(html).toMatch(/<h2[^>]*>President<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Treasurer<\/h2>/);
    expect(html).toMatch(/role="region" aria-label="President"/);
    expect(html).toContain("<th scope=\"col\">Holder</th>");
    expect(html).toMatch(/Sam Example<\/td><td>January 1, 2025<\/td><td><span class="ma-badge ma-badge-success">.*Current<\/span>/);
    expect(html).toContain("<td>Alex Sample</td><td>January 1, 2023</td><td>January 1, 2025</td>");
    expect(html.indexOf("Sam Example")).toBeLessThan(html.indexOf("Alex Sample"));
  });

  it("shows the empty sentence when no position has had a holder", () => {
    const html = renderToStaticMarkup(<OfficerHistoryView positions={[]} labels={labels} />);
    expect(html).toContain(labels.empty);
    expect(html).not.toContain("<table");
  });
});
