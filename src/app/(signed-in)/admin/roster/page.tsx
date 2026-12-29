import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getRosterVisibility } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { ROSTER_FIELDS, ROSTER_LEVELS, type RosterField, type RosterLevel } from "@/lib/settings/club-values";
import { Alert, Button, RadioGroup } from "@/ui";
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
  const levels: Record<RosterLevel, { label: string; details: string }> = {
    public: { label: t("levels.public"), details: t("levelDetails.public") },
    members: { label: t("levels.members"), details: t("levelDetails.members") },
    board: { label: t("levels.board"), details: t("levelDetails.board") },
  };
  const options = ROSTER_LEVELS.map((level) => ({ id: level, ...levels[level] }));
  const hideable = new Set<RosterField>(["email", "phone", "address"]);

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        <p>
          {t("boardNote")} <Link className="ma-link" href="/roster">{t("viewRoster")}</Link>
        </p>
        <form action={saveRosterVisibilityForm} className={styles.form}>
          {ROSTER_FIELDS.map((field) => (
            <RadioGroup
              key={field}
              name={field}
              label={fieldNames[field]}
              {...(hideable.has(field) && { description: t("hideableHelp") })}
              options={options}
              defaultValue={visibility[field]}
              isRequired
            />
          ))}
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
          {saved && (
            <SaveResult>
              <Alert tone="success" title={t("saved")} />
            </SaveResult>
          )}
          {error && (
            <SaveResult>
              <Alert tone="danger" title={t("error")}>
                {error === "forbidden" ? t("forbidden") : t("failed")}
              </Alert>
            </SaveResult>
          )}
        </form>
      </section>
    </SignedInShell>
  );
}
