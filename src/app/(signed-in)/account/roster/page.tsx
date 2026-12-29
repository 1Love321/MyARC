import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getRosterPreference, getRosterVisibility } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import type { RosterLevel } from "@/lib/settings/club-values";
import { Alert, Button, Checkbox } from "@/ui";
import { SaveResult } from "../../admin/SaveResult";
import styles from "../../admin/admin.module.css";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { saveRosterPrivacyForm } from "./actions";

export const dynamic = "force-dynamic";

const path = "/account/roster";
// A ticked box sends this value.
const yes = "yes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rosterPrivacy");
  return { title: t("title") };
}

// What a member hides from other members on the roster (P1-18, docs/specs/roster.md): their own choices only.
export default async function RosterPrivacyPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) =>
    (await isModuleOn(tx, "directory")) ? { preference: await getRosterPreference(tx, person.id), visibility: await getRosterVisibility(tx) } : null,
  );
  // With the directory module off there is no roster to hide anything from.
  if (!found?.preference) notFound();
  const { preference, visibility } = found;
  const { saved, error } = await searchParams;
  const t = await getTranslations("rosterPrivacy");
  const shownTo: Record<RosterLevel, string> = { public: t("shownTo.public"), members: t("shownTo.members"), board: t("shownTo.board") };
  const hidden = [preference.hideEmail && t("fields.email"), preference.hidePhone && t("fields.phone"), preference.hideAddress && t("fields.address")].filter(Boolean);

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        {saved && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              <p>{hidden.length ? t("savedHidden", { fields: hidden.join(", ") }) : t("savedNothingHidden")}</p>
              <Link className="ma-link" href="/roster">
                {t("viewRoster")}
              </Link>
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
        <form action={saveRosterPrivacyForm} className={styles.form}>
          <fieldset className={styles.fieldset} aria-describedby="privacy-help">
            <legend className="ma-label">{t("legend")}</legend>
            <p id="privacy-help" className="ma-help">
              {t("boardNote")}
            </p>
            <Checkbox name="hideEmail" value={yes} defaultSelected={preference.hideEmail}>
              <span>
                {t("hideEmail")}
                <span className="ma-help"> · {shownTo[visibility.email]}</span>
              </span>
            </Checkbox>
            <Checkbox name="hidePhone" value={yes} defaultSelected={preference.hidePhone}>
              <span>
                {t("hidePhone")}
                <span className="ma-help"> · {shownTo[visibility.phone]}</span>
              </span>
            </Checkbox>
            <Checkbox name="hideAddress" value={yes} defaultSelected={preference.hideAddress}>
              <span>
                {t("hideAddress")}
                <span className="ma-help"> · {shownTo[visibility.address]}</span>
              </span>
            </Checkbox>
          </fieldset>
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
        </form>
      </section>
    </SignedInShell>
  );
}
