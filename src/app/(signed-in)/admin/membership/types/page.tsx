import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatMoney } from "@/lib/format";
import { getMembershipType, listMembershipTypes } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { Alert } from "@/ui";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import { SaveResult } from "../../SaveResult";
import styles from "./types.module.css";
import { TypesTable, type TypeRow } from "./TypesTable";

export const dynamic = "force-dynamic";

const path = "/admin/membership/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("membershipTypes");
  return { title: t("title") };
}

// The membership types list (P1-01): every type the club has, offered or retired. Needs membership.manage.
export default async function MembershipTypesPage({ searchParams }: { searchParams: Promise<{ saved?: string; change?: string }> }) {
  const { clubId, person } = await viewer();
  const { saved, change } = await searchParams;
  const { canManage, types, changed } = await withClub(clubId, async (tx) => {
    const canManage = await can(tx, person.id, "membership.manage");
    if (!canManage) return { canManage, types: [], changed: null };
    // ?saved names the type the form just changed, so the message can only describe a change that happened.
    return { canManage, types: await listMembershipTypes(tx, { includeRetired: true }), changed: saved ? await getMembershipType(tx, saved) : null };
  });
  if (!canManage) notFound();
  const t = await getTranslations("membershipTypes");
  const term = (type: (typeof types)[number]) => {
    if (type.termMonths === null) return t("neverExpires");
    if (type.renewalModel === "anniversary") return t("termAnniversary", { months: type.termMonths });
    const years = type.termMonths / 12;
    return type.renewalModel === "calendar_year" ? t("termCalendar", { years }) : t("termFiscal", { years });
  };
  const rows: TypeRow[] = types.map((type) => ({
    id: type.id,
    name: type.name,
    price: type.priceCents === 0 ? t("free") : formatMoney(type.priceCents),
    term: term(type),
    retired: type.retiredAt !== null,
  }));
  const retired = rows.filter((row) => row.retired).length;
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
        <Link className="ma-btn ma-btn-primary" href={`${path}/new`}>
          {t("add")}
        </Link>
      </div>
      <div className={styles.page}>
        {/* With no types, the table's empty state says what to do first. */}
        {rows.length > 0 && (
          <p className="ma-muted">
            {t("count", { count: rows.length, retired })} {t("intro")}
          </p>
        )}
        {changed && (change === "added" || change === "updated" || (change === "retired" && changed.retiredAt)) && (
          <SaveResult>
            {change === "retired" ? (
              <Alert tone="success" title={t("retiredDone", { name: changed.name })}>
                {t("retiredDoneBody")}
              </Alert>
            ) : (
              <Alert tone="success" title={change === "added" ? t("added", { name: changed.name }) : t("updated", { name: changed.name })} />
            )}
          </SaveResult>
        )}
        <TypesTable rows={rows} />
      </div>
    </SignedInShell>
  );
}
