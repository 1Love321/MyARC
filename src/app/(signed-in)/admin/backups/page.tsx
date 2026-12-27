import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { hasBackupStorageSecretKey } from "@/lib/backup-storage/save";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import type { SaveState } from "./actions";
import { StorageForm, TestConnection } from "./StorageForm";

export const dynamic = "force-dynamic";

const path = "/admin/backups";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("backups");
  return { title: t("title") };
}

// Backup storage (P0-14, docs/specs/backup-upload.md). Only people with admin.settings open it.
export default async function BackupStoragePage() {
  const { clubId, person } = await viewer();
  const loaded = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "admin.settings"))) return null;
    return { values: await readSetting(tx, clubId, "backup.storage"), hasSecretKey: await hasBackupStorageSecretKey(tx, clubId) };
  });
  if (!loaded) notFound();
  const initial: SaveState = { status: "idle", ...loaded };
  const t = await getTranslations("backups");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.sections}>
        <section className={styles.section}>
          <p>{t("intro")}</p>
          <p className="ma-muted">{t("keyAdvice")}</p>
          <StorageForm initial={initial} />
        </section>
        <section className={styles.section} aria-labelledby="test-title">
          <h2 id="test-title" className="ma-title-2">
            {t("testTitle")}
          </h2>
          <p className="ma-muted">{t("testIntro")}</p>
          <TestConnection />
        </section>
      </div>
    </SignedInShell>
  );
}
