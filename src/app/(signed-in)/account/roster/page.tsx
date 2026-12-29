import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getRosterPreference } from "@/lib/membership";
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
  const preference = (await withClub(clubId, (tx) => getRosterPreference(tx, person.id)))!;
  const { saved, error } = await searchParams;
  const t = await getTranslations("rosterPrivacy");

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        <form action={saveRosterPrivacyForm} className={styles.form}>
          <fieldset className={styles.fieldset} aria-describedby="privacy-help">
            <legend className="ma-label">{t("legend")}</legend>
            <p id="privacy-help" className="ma-muted">
              {t("boardNote")}
            </p>
            <Checkbox name="hideEmail" value={yes} defaultSelected={preference.hideEmail}>
              {t("hideEmail")}
            </Checkbox>
            <Checkbox name="hidePhone" value={yes} defaultSelected={preference.hidePhone}>
              {t("hidePhone")}
            </Checkbox>
            <Checkbox name="hideAddress" value={yes} defaultSelected={preference.hideAddress}>
              {t("hideAddress")}
            </Checkbox>
          </fieldset>
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
          {saved && (
            <SaveResult>
              <Alert tone="success" title={t("saved")}>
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
        </form>
      </section>
    </SignedInShell>
  );
}
