"use client";
import { DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import type { HistoryPosition, HistoryTerm } from "./history";
import styles from "./officer-history.module.css";

export type OfficerHistoryLabels = {
  holder: string;
  start: string;
  end: string;
  current: string;
  upcoming: string;
  empty: string;
  positionEmpty: string;
};

/** A section and table per position, or the empty sentence. A client component, since DataTable's cells are functions. */
export function OfficerHistoryView({ positions, labels }: { positions: HistoryPosition[]; labels: OfficerHistoryLabels }) {
  if (positions.length === 0) return <p className="ma-muted">{labels.empty}</p>;
  const columns: DataTableColumn<HistoryTerm>[] = [
    { id: "holder", name: labels.holder, cell: (term) => term.holder },
    { id: "start", name: labels.start, cell: (term) => term.start },
    {
      id: "end",
      name: labels.end,
      cell: (term) => (
        <span className={styles.end}>
          {term.end}
          {term.status === "current" && <StatusBadge tone="success">{labels.current}</StatusBadge>}
          {term.status === "upcoming" && <StatusBadge tone="info">{labels.upcoming}</StatusBadge>}
        </span>
      ),
    },
  ];
  return (
    <div className={styles.list}>
      {/* Plain sections, not landmarks: the table's scrolling region already carries the position's name. */}
      {positions.map((position) => (
        <section key={position.id} className={styles.section}>
          <h2 className="ma-title-2">{position.name}</h2>
          <DataTable label={position.name} columns={columns} rows={position.terms} empty={labels.positionEmpty} />
        </section>
      ))}
    </div>
  );
}
