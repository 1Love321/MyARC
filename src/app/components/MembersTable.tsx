"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatMoney } from "@/lib/format";
import { DataTable, StatusBadge, type DataTableColumn, type SortDescriptor, type StatusTone } from "@/ui";

type Member = { id: string; name: string; callsign: string; status: "active" | "grace" | "lapsed"; paidCents: number };

const tones: Record<Member["status"], StatusTone> = { active: "success", grace: "warning", lapsed: "danger" };

// Sample data only.
const members: Member[] = [
  { id: "1", name: "Pat Example", callsign: "N0CALL", status: "active", paidCents: 2500 },
  { id: "2", name: "Sam Sample", callsign: "N0CALL/2", status: "grace", paidCents: 0 },
  { id: "3", name: "Alex Placeholder", callsign: "N0CALL/P", status: "lapsed", paidCents: 1250 },
];

export function MembersTable() {
  const t = useTranslations("components");
  const [sort, setSort] = useState<SortDescriptor>({ column: "name", direction: "ascending" });
  const words = { active: t("badgeActive"), grace: t("badgeGrace"), lapsed: t("badgeLapsed") };
  const columns: DataTableColumn<Member>[] = [
    { id: "name", name: t("colName"), sortable: true, cell: (m) => m.name },
    { id: "callsign", name: t("colCallsign"), sortable: true, callsign: true, cell: (m) => m.callsign },
    { id: "status", name: t("colStatus"), cell: (m) => <StatusBadge tone={tones[m.status]}>{words[m.status]}</StatusBadge> },
    { id: "paidCents", name: t("colPaid"), sortable: true, numeric: true, cell: (m) => formatMoney(m.paidCents) },
  ];
  const key = sort.column as "name" | "callsign" | "paidCents";
  const rows = [...members].sort((a, b) => {
    const order = typeof a[key] === "number" ? (a[key] as number) - (b[key] as number) : String(a[key]).localeCompare(String(b[key]));
    return sort.direction === "ascending" ? order : -order;
  });
  return <DataTable label={t("tableLabel")} columns={columns} rows={rows} sort={sort} onSortChange={setSort} empty={t("tableEmpty")} />;
}
