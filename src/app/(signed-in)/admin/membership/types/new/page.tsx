import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SignedInShell } from "../../../../SignedInShell";
import { loadTypeForm } from "../form-page";
import { TypeForm } from "../TypeForm";

export const dynamic = "force-dynamic";

const listPath = "/admin/membership/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("membershipTypes");
  return { title: t("addTitle") };
}

// Add membership type (P1-01): a Form page with the term preview. Needs membership.manage.
export default async function AddMembershipTypePage() {
  const data = await loadTypeForm();
  if (!data) notFound();
  const t = await getTranslations("membershipTypes");
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("addTitle")}</h1>
      </div>
      <TypeForm values={data.values} today={data.today} fiscalYearStart={data.fiscalYearStart} />
    </SignedInShell>
  );
}
