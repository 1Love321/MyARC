"use client";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/ui";
import styles from "./import.module.css";

export type ProblemRow = { id: string; line: number; column: string; value: string; problem: string };

/** Every problem, by line in the file: which column, what it holds, and what to fix, in plain words. */
export function ProblemsTable({ rows }: { rows: ProblemRow[] }) {
  const t = useTranslations("memberImport");
  const columns: DataTableColumn<ProblemRow>[] = [
    { id: "line", name: t("line"), cell: (row) => row.line },
    {
      id: "column",
      name: t("column"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>{row.column}</span>
          <span className="ma-muted">{row.value || t("emptyValue")}</span>
        </div>
      ),
    },
    { id: "problem", name: t("problem"), cell: (row) => row.problem },
  ];
  return <DataTable label={t("problemsTable")} columns={columns} rows={rows} empty={t("noProblems")} />;
}
