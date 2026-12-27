import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { sql } from "drizzle-orm";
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
  // "Today" is the database's current_date, as `can` uses for who holds a position now.
  const positions = await withClub(clubId, async (tx) => {
    const { rows } = await tx.execute<{ today: string }>(sql`select current_date::text as today`);
    return groupHistory(await positionHistory(tx), rows[0]!.today);
  });
  const t = await getTranslations("officerHistory");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <OfficerHistoryView
        positions={positions}
        labels={{
          holder: t("holder"),
          start: t("start"),
          end: t("end"),
          current: t("current"),
          upcoming: t("upcoming"),
          empty: t("empty"),
          positionEmpty: t("positionEmpty"),
        }}
      />
    </SignedInShell>
  );
}
