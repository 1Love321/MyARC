import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { can } from "@/lib/permissions";
import styles from "./dashboard.module.css";
import { SignedInShell } from "../SignedInShell";
import { viewer } from "../viewer";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("title") };
}

// The Dashboard page type (docs/design/system/brand/3-layout.md): a card grid, empty until modules add their tasks.
export default async function DashboardPage() {
  const t = await getTranslations("dashboard");
  const { clubId, person } = await viewer();
  const canSetUp = await withClub(clubId, (tx) => can(tx, person.id, "admin.access"));
  return (
    <SignedInShell current="/">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.grid}>
        <section className="ma-card" aria-labelledby="dashboard-empty">
          <h2 id="dashboard-empty" className="ma-card-title">
            {t("emptyTitle")}
          </h2>
          <p className="ma-muted">{t("emptyBody")}</p>
          {canSetUp && (
            <p>
              <Link className="ma-link" href="/admin">
                {t("chooseModules")}
              </Link>
            </p>
          )}
        </section>
      </div>
    </SignedInShell>
  );
}
