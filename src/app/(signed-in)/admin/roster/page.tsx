import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getRosterVisibility } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { ROSTER_FIELDS, ROSTER_LEVELS, type RosterField, type RosterLevel } from "@/lib/settings/club-values";
import { Alert, Button, Select } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveRosterVisibilityForm } from "./actions";

export const dynamic = "force-dynamic";

const path = "/admin/roster";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rosterVisibility");
  return { title: t("title") };
}

// Who sees each roster field (P1-17, docs/specs/roster.md). Only people with membership.manage open it.
export default async function RosterVisibilityPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const visibility = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? getRosterVisibility(tx) : null));
  const { saved, error } = await searchParams;
  const t = await getTranslations("rosterVisibility");
  // A save refused because the permission went away lands here: say nothing changed, without the form.
  if (!visibility && error === "forbidden") {
    return (
      <SignedInShell current={path}>
        <div className="ma-pagehead">
          <h1 className="ma-title-1">{t("title")}</h1>
        </div>
        <SaveResult>
          <Alert tone="danger" title={t("error")}>
            {t("forbidden")}
          </Alert>
        </SaveResult>
      </SignedInShell>
    );
  }
  if (!visibility) notFound();
  const tFields = await getTranslations("roster.fields");
  // Literal keys, so the message test can check them.
  const fieldNames: Record<RosterField, string> = {
    name: tFields("name"),
    callSign: tFields("callSign"),
    licenseClass: tFields("licenseClass"),
    membershipType: tFields("membershipType"),
    email: tFields("email"),
    phone: tFields("phone"),
    address: tFields("address"),
  };
  const levels: Record<RosterLevel, string> = { public: t("levels.public"), members: t("levels.members"), board: t("levels.board") };
  const options = ROSTER_LEVELS.map((level) => ({ id: level, label: levels[level] }));
  const hideable = new Set<RosterField>(["email", "phone", "address"]);
  const publicFields = ROSTER_FIELDS.filter((field) => visibility[field] === "public").map((field) => fieldNames[field]);

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        {saved && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              {publicFields.length ? t("savedPublic", { fields: publicFields.join(", ") }) : t("savedNothingPublic")}
            </Alert>
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={t("error")}>
              {t("failed")}
            </Alert>
          </SaveResult>
        )}
        <p>{t("intro")}</p>
        <dl className="ma-facts">
          <dt>{levels.public}</dt>
          <dd>{t("levelDetails.public")}</dd>
          <dt>{levels.members}</dt>
          <dd>{t("levelDetails.members")}</dd>
          <dt>{levels.board}</dt>
          <dd>{t("levelDetails.board")}</dd>
        </dl>
        <p>
          <Link className="ma-link" href="/roster">
            {t("viewRoster")}
          </Link>
        </p>
        <form action={saveRosterVisibilityForm} className={styles.form}>
          {ROSTER_FIELDS.map((field) => (
            <Select
              key={field}
              name={field}
              label={fieldNames[field]}
              {...(hideable.has(field) && { description: t("hideableHelp") })}
              options={options}
              defaultSelectedKey={visibility[field]}
              isRequired
            />
          ))}
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
        </form>
      </section>
    </SignedInShell>
  );
}
