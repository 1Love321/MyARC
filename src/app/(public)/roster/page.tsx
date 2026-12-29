import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { signedInPerson } from "@/lib/auth";
import { rosterFor, type LicenseClass } from "@/lib/membership";
import { clubBranding, PublicPage } from "../../PublicPage";
import { memberLabels } from "../../(signed-in)/membership/members/labels";
import { SignedInShell } from "../../(signed-in)/SignedInShell";
import { RosterTable, type RosterTableRow } from "./RosterTable";
import styles from "./roster.module.css";

// Who sees what depends on the session and the club's settings on each request.
export const dynamic = "force-dynamic";

const rosterPath = "/roster";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("roster");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("myarc") }) };
}

// The roster (P1-17, P1-18, docs/specs/roster.md): one address for every viewer. rosterFor reads only
// the fields this viewer may see, so the page can't send a hidden value to the browser.
export default async function RosterPage() {
  const branding = await clubBranding();
  if (!branding) notFound();
  const { clubId } = branding;
  const viewer = await signedInPerson(clubId, await headers());
  // As on every signed-in page: someone who needs strong sign-in gets it before seeing anything more.
  if (viewer?.needsStrong && !viewer.strong) redirect("/account/security");
  const roster = await withClub(clubId, (tx) => rosterFor(tx, viewer?.id ?? null));
  const t = await getTranslations("roster");
  const { classes } = await memberLabels();
  const rows: RosterTableRow[] = roster.rows.map((row, index) => ({
    ...row,
    id: row.personId ?? String(index),
    ...(row.licenseClass && { licenseClass: classes[row.licenseClass as LicenseClass] }),
  }));
  const body = (intro: string, nothing: string, after?: ReactNode) => (
    <div className={styles.page}>
      <h1 className="ma-title-1">{t("title")}</h1>
      {roster.fields.length === 0 ? (
        <p>{nothing}</p>
      ) : (
        <>
          <p>{intro}</p>
          {rows.length > 0 && <p className="ma-muted">{t("count", { count: rows.length })}</p>}
          <RosterTable fields={roster.fields} rows={rows} />
        </>
      )}
      {after}
    </div>
  );

  if (viewer) return <SignedInShell current={rosterPath}>{body(t("intro"), t("nothingShared"))}</SignedInShell>;
  return (
    <PublicPage branding={branding}>
      {body(
        t("publicIntro"),
        t("notShared"),
        <p>
          {roster.fields.length > 0 && <>{t("signInForMore")} </>}
          <Link className="ma-link" href="/sign-in">{t("signIn")}</Link>
        </p>,
      )}
    </PublicPage>
  );
}

