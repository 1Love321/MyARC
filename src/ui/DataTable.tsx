"use client";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "react-aria-components";

export interface DataTableColumn<T> {
  id: string;
  name: string;
  cell: (row: T) => ReactNode;
  sortable?: boolean;
  /** Money and counts: right-aligned, tabular figures. */
  numeric?: boolean;
  callsign?: boolean;
}

export interface SortDescriptor {
  column: string;
  direction: "ascending" | "descending";
}

export interface DataTableProps<T extends { id: string }> {
  /** Names the table and its scrolling region: "Members". */
  label: string;
  columns: DataTableColumn<T>[];
  rows: T[];
  sort?: SortDescriptor;
  onSortChange?: (sort: SortDescriptor) => void;
  /** A sentence and the next step, shown instead of an empty grid. */
  empty: ReactNode;
}

/** The first press sorts a column ascending; the next press reverses it. */
export function nextSort(current: SortDescriptor | undefined, column: string): SortDescriptor {
  const reverse = current?.column === column && current.direction === "ascending";
  return { column, direction: reverse ? "descending" : "ascending" };
}

const unsorted = "none";
const sortIcons = { ascending: ArrowUp, descending: ArrowDown, none: ArrowUpDown };

function cellClass(column: { numeric?: boolean; callsign?: boolean }) {
  return column.numeric ? "ma-num" : column.callsign ? "ma-callsign" : undefined;
}

export function DataTable<T extends { id: string }>({ label, columns, rows, sort, onSortChange, empty }: DataTableProps<T>) {
  if (rows.length === 0) return <p className="ma-muted">{empty}</p>;
  return (
    // Focusable and named, so keyboard users can scroll it sideways on a narrow screen (WCAG 2.1.1).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region must take focus
    <div className="ma-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="ma-table">
        <thead>
          <tr>
            {columns.map((column) => {
              if (!column.sortable) {
                return (
                  <th key={column.id} scope="col" className={column.numeric ? "ma-num" : undefined}>
                    {column.name}
                  </th>
                );
              }
              const direction = sort?.column === column.id ? sort.direction : unsorted;
              const Icon = sortIcons[direction];
              return (
                <th key={column.id} scope="col" aria-sort={direction} className={column.numeric ? "ma-num" : undefined}>
                  <Button className="ma-sort" onPress={() => onSortChange?.(nextSort(sort, column.id))}>
                    {column.name}
                    <Icon className="ma-icon" aria-hidden />
                  </Button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => (
                <td key={column.id} className={cellClass(column)}>
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
