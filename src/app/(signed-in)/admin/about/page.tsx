import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatCalendarDate } from "@/lib/format";
import { can } from "@/lib/permissions";
import { getReleaseNotes, getVersion, type Release } from "@/lib/version";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "./about.module.css";
import { ReleaseNotes } from "./ReleaseNotes";

export const dynamic = "force-dynamic";

const path = "/admin/about";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("about");
  return { title: t("title") };
}

function readReleaseNotes(): Release[] | null {
  try {
    return getReleaseNotes();
  } catch (error) {
    console.error("The release notes in CHANGELOG.md couldn't be read.", error);
    return null;
  }
}

// The running version and the release notes (P0-15, docs/specs/about-and-upgrade.md), for anyone with admin.access.
export default async function AboutPage() {
  const { clubId, person } = await viewer();
  if (!(await withClub(clubId, (tx) => can(tx, person.id, "admin.access")))) notFound();
  const t = await getTranslations("about");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <dl className={styles.version}>
          <dt className="ma-label">{t("version")}</dt>
          <dd>{getVersion()}</dd>
        </dl>
        <ReleaseNotes
          releases={readReleaseNotes()}
          labels={{
            unreleased: t("unreleased"),
            released: (date) => t("released", { date: formatCalendarDate(date) }),
            emptyTitle: t("emptyTitle"),
            emptyBody: t("emptyBody"),
            errorTitle: t("errorTitle"),
            errorBody: t("errorBody"),
          }}
        />
      </div>
    </SignedInShell>
  );
}
