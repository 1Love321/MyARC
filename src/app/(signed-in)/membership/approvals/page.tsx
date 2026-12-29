import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDate } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "./approvals.module.css";
import { loadQueue } from "./load";
import { QueueTable } from "./QueueTable";
import { approvalLabels, STATUS_TONES } from "./tones";

export const dynamic = "force-dynamic";

const path = "/membership/approvals";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("approvals");
  return { title: t("title") };
}

// The approvals queue (P1-04, P1-05, docs/specs/approvals.md). Needs membership.approve.
export default async function ApprovalsPage() {
  const { clubId, person } = await viewer();
  const rows = await withClub(clubId, (tx) => loadQueue(tx, person.id));
  if (!rows) notFound();
  const t = await getTranslations("approvals");
  const timeZone = await getSetting(clubId, "club.timeZone");
  const labels = await approvalLabels();
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <p className="ma-muted">{t("intro")}</p>
        <QueueTable
          rows={rows.map((row) => ({
            id: row.id,
            name: row.name,
            callSign: row.callSign,
            type: row.typeName,
            status: labels.statuses[row.status],
            tone: STATUS_TONES[row.status],
            submitted: row.submittedAt ? formatDate(row.submittedAt, { timeZone }) : "",
          }))}
        />
      </div>
    </SignedInShell>
  );
}
