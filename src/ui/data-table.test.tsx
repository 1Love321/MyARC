import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataTable, nextSort, type DataTableColumn } from "./index";

type Row = { id: string; callsign: string; paid: number };
const columns: DataTableColumn<Row>[] = [
  { id: "callsign", name: "Callsign", callsign: true, sortable: true, cell: (row) => row.callsign },
  { id: "paid", name: "Paid", numeric: true, cell: (row) => row.paid },
];
const rows: Row[] = [{ id: "1", callsign: "N0CALL", paid: 25 }];
const table = { label: "Members", columns, empty: "No members yet" };
const sorted = { column: "callsign", direction: "ascending" } as const;

describe("DataTable", () => {
  it("puts a button in sortable headers and aria-sort on each header cell", () => {
    const html = renderToStaticMarkup(
      <DataTable {...table} rows={rows} sort={sorted} />,
    );
    expect(html).toMatch(/<th[^>]*aria-sort="ascending"[^>]*>\s*<button[^>]*class="ma-sort"/);
    expect(html).toMatch(/<th[^>]*class="ma-num"[^>]*>Paid<\/th>/);
    expect(html).toMatch(/<td class="ma-callsign">N0CALL<\/td>/);
    expect(html).toMatch(/class="ma-table-wrap"[^>]*tabindex="0"|tabindex="0"[^>]*class="ma-table-wrap"/);
  });

  it("marks unsorted sortable columns with aria-sort none", () => {
    const html = renderToStaticMarkup(<DataTable {...table} rows={rows} />);
    expect(html).toMatch(/<th[^>]*aria-sort="none"/);
  });

  it("shows the empty sentence instead of an empty grid", () => {
    const html = renderToStaticMarkup(<DataTable {...table} rows={[]} />);
    expect(html).not.toContain("<table");
    expect(html).toContain("No members yet");
  });
});

describe("nextSort", () => {
  it("sorts a new column ascending first, then reverses", () => {
    expect(nextSort(undefined, "paid")).toEqual({ column: "paid", direction: "ascending" });
    expect(nextSort({ column: "callsign", direction: "descending" }, "paid")).toEqual({ column: "paid", direction: "ascending" });
    expect(nextSort({ column: "paid", direction: "ascending" }, "paid")).toEqual({ column: "paid", direction: "descending" });
    expect(nextSort({ column: "paid", direction: "descending" }, "paid")).toEqual({ column: "paid", direction: "ascending" });
  });
});
