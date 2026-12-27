import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { can } from "@/lib/permissions";
import { currentHolders, positionHistory } from "@/lib/positions";
import { Alert } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { SaveResult } from "../SaveResult";
import { dayBefore, showDate } from "./dates";
import styles from "./positions.module.css";
import { PositionsTable } from "./PositionsTable";

export const dynamic = "force-dynamic";

const path = "/admin/positions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("positions");
  return { title: t("title") };
}

// The positions list (P0-08): anyone with admin.access sees who holds each position; admin.positions moves them.
export default async function PositionsPage({ searchParams }: { searchParams: Promise<{ moved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const { moved, error } = await searchParams;
  const { canOpen, canMove, holders, terms } = await withClub(clubId, async (tx) => ({
    canOpen: await can(tx, person.id, "admin.access"),
    canMove: await can(tx, person.id, "admin.positions"),
    holders: await currentHolders(tx),
    terms: moved ? await positionHistory(tx) : [],
  }));
  if (!canOpen) notFound();
  const t = await getTranslations("positions");
  const rows = holders.map((holder) => ({
    id: holder.positionId,
    name: holder.positionName,
    holder: holder.personName,
    started: holder.startDate && showDate(holder.startDate),
  }));
  // ?moved names the term the move started; the previous holder's term is the one that ended that day.
  const latest = terms.find((term) => term.termId === moved);
  // Terms come in start order, so with several moves that day the last match is the one this move ended.
  const previous = latest && terms.findLast((term) => term.positionId === latest.positionId && term.endDate === latest.startDate);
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
        {latest && (
          <SaveResult>
            <Alert tone="success" title={t("moved", { position: latest.positionName, holder: latest.personName, date: showDate(latest.startDate) })}>
              {previous && t("movedFrom", { previous: previous.personName, lastDay: showDate(dayBefore(latest.startDate)), holder: latest.personName })}
            </Alert>
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={t("forbidden")} />
          </SaveResult>
        )}
        {!canMove && <p>{t("readOnly")}</p>}
        <PositionsTable rows={rows} canMove={canMove} />
      </div>
    </SignedInShell>
  );
}
