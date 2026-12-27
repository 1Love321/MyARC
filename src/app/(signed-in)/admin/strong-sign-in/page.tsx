import type { Metadata } from "next";
import Link from "next/link";
import { Lock } from "lucide-react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { ALWAYS_STRONG_ROLE, readStrongSignInView, type StrongSignInChoice } from "@/lib/auth/strong-settings";
import { can } from "@/lib/permissions";
import { Alert, Button, Checkbox } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveStrongSignInForm } from "./actions";

export const dynamic = "force-dynamic";

const path = "/admin/strong-sign-in";
const REASONS = ["administrator", "unknown", "forbidden", "failed"] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("strongSignInSettings");
  return { title: t("title") };
}

// Who needs strong sign-in (P0-07, docs/specs/strong-sign-in-settings.md). Only people with admin.settings open it.
export default async function StrongSignInSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const view = await withClub(clubId, async (tx) => ((await can(tx, person.id, "admin.settings")) ? readStrongSignInView(tx, clubId) : null));
  if (!view) notFound();
  const { saved, error } = await searchParams;
  const reason = REASONS.find((r) => r === error) ?? (error ? "failed" : null);
  const t = await getTranslations("strongSignInSettings");
  const tRoles = await getTranslations("roles");
  // The built-in roles' names; a club's own role has a name of its own.
  const builtIn: Record<string, string> = {
    treasurer: tRoles("treasurer"),
    membershipManager: tRoles("membershipManager"),
    member: tRoles("member"),
  };
  const roleName = (choice: StrongSignInChoice) => choice.name ?? builtIn[choice.value] ?? choice.value;
  const errors: Record<(typeof REASONS)[number], string> = {
    administrator: t("errors.administrator"),
    unknown: t("errors.unknown"),
    forbidden: t("errors.forbidden"),
    failed: t("errors.failed"),
  };
  const label = (choice: StrongSignInChoice, name: string) => (choice.missing ? t("missing", { name }) : name);

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        <p>{t("intro")}</p>
        <form action={saveStrongSignInForm} className={styles.form}>
          <fieldset className={styles.fieldset}>
            <legend className="ma-label">{t("rolesLegend")}</legend>
            <input type="hidden" name="role" value={ALWAYS_STRONG_ROLE} />
            <div className={styles.fixedChoice}>
              <Lock className={styles.fixedIcon} aria-hidden />
              <span>
                {t("administrator")} <span className="ma-muted">({t("administratorAlways")})</span>
              </span>
            </div>
            {view.roles.map((choice) => (
              <Checkbox key={choice.value} name="role" value={choice.value} defaultSelected={choice.checked}>
                {label(choice, roleName(choice))}
              </Checkbox>
            ))}
          </fieldset>
          <fieldset className={styles.fieldset} aria-describedby="positions-help">
            <legend className="ma-label">{t("positionsLegend")}</legend>
            <p id="positions-help" className="ma-muted">
              {t("positionsHelp")}
            </p>
            {!view.positions.some((choice) => !choice.missing) && (
              <p>
                {t("noPositions")}{" "}
                <Link className="ma-link" href="/admin/positions">
                  {t("addPositions")}
                </Link>
              </p>
            )}
            {view.positions.map((choice) => (
              <Checkbox key={choice.value} name="position" value={choice.value} defaultSelected={choice.checked}>
                {label(choice, choice.value)}
              </Checkbox>
            ))}
          </fieldset>
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
          {saved && (
            <SaveResult>
              <Alert tone={saved === "unchanged" ? "info" : "success"} title={saved === "unchanged" ? t("unchanged") : t("saved")} />
            </SaveResult>
          )}
          {reason && (
            <SaveResult>
              <Alert tone="danger" title={t("error")}>
                {errors[reason]}
              </Alert>
            </SaveResult>
          )}
        </form>
      </section>
    </SignedInShell>
  );
}
