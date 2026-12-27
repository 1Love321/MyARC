import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { readEmailSettings } from "@/lib/email/settings";
import { can } from "@/lib/permissions";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { EmailSettingsForm } from "./EmailSettingsForm";

export const dynamic = "force-dynamic";

const path = "/admin/email";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("emailSettings");
  return { title: t("title") };
}

// The club's email transport and a test button (P0-13); only for people with admin.settings.
export default async function EmailSettingsPage() {
  const { clubId, person } = await viewer();
  const settings = await withClub(clubId, async (tx) => ((await can(tx, person.id, "admin.settings")) ? readEmailSettings(tx, clubId) : null));
  if (!settings) notFound();
  const t = await getTranslations("emailSettings");
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <EmailSettingsForm settings={settings} email={person.email} />
    </SignedInShell>
  );
}
