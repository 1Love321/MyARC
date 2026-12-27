"use client";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/ui";

export type PositionRow = { id: string; name: string; holder: string | null; started: string | null };

/** The positions list: who holds each position today and since when. */
export function PositionsTable({ rows }: { rows: PositionRow[] }) {
  const t = useTranslations("positions");
  const columns: DataTableColumn<PositionRow>[] = [
    { id: "name", name: t("position"), cell: (row) => row.name },
    { id: "holder", name: t("holder"), cell: (row) => row.holder ?? <span className="ma-muted">{t("vacant")}</span> },
    { id: "started", name: t("started"), cell: (row) => row.started ?? "" },
  ];
  return <DataTable label={t("title")} columns={columns} rows={rows} empty={t("empty")} />;
}
