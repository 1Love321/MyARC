import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { moduleStates } from "@/lib/modules";
import { can } from "@/lib/permissions";
import { Alert, Button, Checkbox, StatusBadge } from "@/ui";
import { SignedInShell } from "../SignedInShell";
import { viewer } from "../viewer";
import styles from "./admin.module.css";
import { saveModules } from "./actions";
import { SaveResult } from "./SaveResult";

export const dynamic = "force-dynamic";

const path = "/admin";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("title") };
}

// The admin area's module switches (P0-05). Anyone with admin.access sees them; admin.settings changes them.
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const { canOpen, canChange, states } = await withClub(clubId, async (tx) => ({
    canOpen: await can(tx, person.id, "admin.access"),
    canChange: await can(tx, person.id, "admin.settings"),
    states: (await moduleStates(tx)).filter(({ module }) => !module.core),
  }));
  if (!canOpen) notFound();
  const { saved, error } = await searchParams;
  const t = await getTranslations("admin");
  // Every switchable module in src/lib/modules/registry.ts; a unit test keeps this list complete.
  const names: Record<string, string> = {
    membership: t("modules.membership"),
    finance: t("modules.finance"),
    directory: t("modules.directory"),
  };
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section} aria-labelledby="modules-title">
        <h2 id="modules-title" className="ma-title-2">
          {t("modulesTitle")}
        </h2>
        <p className="ma-muted">{t("modulesIntro")}</p>
        {canChange ? (
          <form action={saveModules} className={styles.form}>
            <fieldset className={styles.fieldset}>
              <legend className="ma-label">{t("modulesLegend")}</legend>
              {states.map(({ module, on }) => (
                <Checkbox key={module.key} name="module" value={module.key} defaultSelected={on}>
                  {names[module.key] ?? module.key}
                </Checkbox>
              ))}
            </fieldset>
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
                  {error === "forbidden" ? t("forbidden") : t("errorFix")}
                </Alert>
              </SaveResult>
            )}
          </form>
        ) : (
          <>
            <p>{t("readOnly")}</p>
            <ul className={styles.list}>
              {states.map(({ module, on }) => (
                <li key={module.key}>
                  <span>{names[module.key] ?? module.key}</span>
                  <StatusBadge tone={on ? "success" : "info"}>{on ? t("on") : t("off")}</StatusBadge>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </SignedInShell>
  );
}
