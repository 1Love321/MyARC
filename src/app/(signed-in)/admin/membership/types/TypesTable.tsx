"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, StatusBadge, type DataTableColumn } from "@/ui";
import styles from "./types.module.css";

export type TypeRow = { id: string; name: string; price: string; term: string; retired: boolean };

/** The membership types list. The edit link sits under the name, so phones keep three columns; a retired type shows its Retired badge there instead. */
export function TypesTable({ rows }: { rows: TypeRow[] }) {
  const t = useTranslations("membershipTypes");
  const columns: DataTableColumn<TypeRow>[] = [
    {
      id: "name",
      name: t("name"),
      cell: (row) => (
        <div className={styles.nameCell}>
          <span>{row.name}</span>
          {row.retired ? (
            <span className={styles.badge}>
              <StatusBadge tone="info">{t("retired")}</StatusBadge>
            </span>
          ) : (
            <Link className={`ma-link ${styles.target}`} href={`/admin/membership/types/${row.id}`} aria-label={t("editLabel", { name: row.name })}>
              {t("edit")}
            </Link>
          )}
        </div>
      ),
    },
    { id: "price", name: t("price"), numeric: true, cell: (row) => row.price },
    { id: "term", name: t("term"), cell: (row) => row.term },
  ];
  return <DataTable label={t("title")} columns={columns} rows={rows} empty={t("empty")} />;
}
