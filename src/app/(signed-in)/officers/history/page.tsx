import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { positionHistory } from "@/lib/positions";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { groupHistory } from "./history";
import { OfficerHistoryView } from "./OfficerHistoryView";

export const dynamic = "force-dynamic";

const path = "/officers/history";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("officerHistory");
  return { title: t("title") };
}

// Every holder of each position with dates (P0-09). Club information, so every signed-in person may see it.
export default async function OfficerHistoryPage() {
  const { clubId } = await viewer();
  const positions = groupHistory(await withClub(clubId, (tx) => positionHistory(tx)));
  const t = await getTranslations("officerHistory");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <OfficerHistoryView
        positions={positions}
        labels={{ holder: t("holder"), start: t("start"), end: t("end"), current: t("current"), empty: t("empty") }}
      />
    </SignedInShell>
  );
}
