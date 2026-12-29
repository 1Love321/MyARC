import { getTranslations } from "next-intl/server";
import type { ImportCounts } from "@/lib/membership";
import styles from "./import.module.css";

const KEYS: (keyof ImportCounts)[] = ["rows", "newPeople", "matchedPeople", "records", "terms", "households", "householdMembers", "unchanged"];

/** An import's counts, each label beside its number. */
export async function Counts({ counts }: { counts: ImportCounts }) {
  const t = await getTranslations("memberImport");
  const labels: Record<keyof ImportCounts, string> = {
    rows: t("counts.rows"),
    newPeople: t("counts.newPeople"),
    matchedPeople: t("counts.matchedPeople"),
    records: t("counts.records"),
    terms: t("counts.terms"),
    households: t("counts.households"),
    householdMembers: t("counts.householdMembers"),
    unchanged: t("counts.unchanged"),
  };
  return (
    <dl className={styles.counts}>
      {KEYS.map((key) => (
        <div key={key}>
          <dt>{labels[key]}</dt>
          <dd className="ma-num">{counts[key]}</dd>
        </div>
      ))}
    </dl>
  );
}
