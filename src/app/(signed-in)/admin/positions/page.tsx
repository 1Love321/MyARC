import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { can } from "@/lib/permissions";
import { currentHolders } from "@/lib/positions";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { showDate } from "./dates";
import styles from "./positions.module.css";
import { PositionsTable } from "./PositionsTable";

export const dynamic = "force-dynamic";

const path = "/admin/positions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("positions");
  return { title: t("title") };
}

// The positions list (P0-08): anyone with admin.access sees who holds each position; admin.positions moves them.
export default async function PositionsPage() {
  const { clubId, person } = await viewer();
  const { canOpen, canMove, holders } = await withClub(clubId, async (tx) => ({
    canOpen: await can(tx, person.id, "admin.access"),
    canMove: await can(tx, person.id, "admin.positions"),
    holders: await currentHolders(tx),
  }));
  if (!canOpen) notFound();
  const t = await getTranslations("positions");
  const rows = holders.map((holder) => ({
    id: holder.positionId,
    name: holder.positionName,
    holder: holder.personName,
    started: holder.startDate && showDate(holder.startDate),
  }));
  const vacant = holders.filter((holder) => !holder.personId).length;
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <p className="ma-muted">
          {t("count", { count: holders.length, vacant })} {t("intro")}
        </p>
        {!canMove && <p>{t("readOnly")}</p>}
        <PositionsTable rows={rows} />
      </div>
    </SignedInShell>
  );
}
