"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/ui";
import styles from "./positions.module.css";

export type PositionRow = { id: string; name: string; holder: string | null; started: string | null };

/** The positions list: who holds each position today and since when. The move link sits under the name, so phones keep three columns. */
export function PositionsTable({ rows, canMove }: { rows: PositionRow[]; canMove: boolean }) {
  const t = useTranslations("positions");
  const columns: DataTableColumn<PositionRow>[] = [
    {
      id: "name",
      name: t("position"),
      cell: (row) => (
        <div className={styles.nameCell}>
          <span>{row.name}</span>
          {canMove && (
            <Link className={`ma-link ${styles.target}`} href={`/admin/positions/${row.id}/move`} aria-label={t("moveLabel", { position: row.name })}>
              {t("move")}
            </Link>
          )}
        </div>
      ),
    },
    { id: "holder", name: t("holder"), cell: (row) => row.holder ?? <span className="ma-muted">{t("vacant")}</span> },
    { id: "started", name: t("started"), cell: (row) => row.started ?? "" },
  ];
  return <DataTable label={t("title")} columns={columns} rows={rows} empty={t("empty")} />;
}
