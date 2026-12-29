"use client";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import styles from "./import.module.css";

export type SampleRow = { id: string; line: number; name: string; callSign: string | null; matched: boolean; problems: boolean; term: string; household: string };

/** The first rows as they will be imported: who (new or already in the club), and their term with their household under it, in three columns so a phone shows them. */
export function SampleTable({ rows }: { rows: SampleRow[] }) {
  const t = useTranslations("memberImport");
  const columns: DataTableColumn<SampleRow>[] = [
    { id: "line", name: t("line"), cell: (row) => row.line },
    {
      id: "person",
      name: t("person"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>{row.name}</span>
          {row.callSign && <span className="ma-callsign">{row.callSign}</span>}
          <span className="ma-muted">{row.matched ? t("isMatched") : t("isNew")}</span>
          {row.problems && (
            <span>
              <StatusBadge tone="danger">{t("hasProblems")}</StatusBadge>
            </span>
          )}
        </div>
      ),
    },
    {
      id: "term",
      name: t("termAndHousehold"),
      cell: (row) => (
        <div className={styles.stack}>
          <span>{row.term}</span>
          <span className="ma-muted">{row.household}</span>
        </div>
      ),
    },
  ];
  return <DataTable label={t("sampleTable")} columns={columns} rows={rows} empty={t("noRows")} />;
}
