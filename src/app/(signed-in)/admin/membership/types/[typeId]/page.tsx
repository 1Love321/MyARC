import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SignedInShell } from "../../../../SignedInShell";
import { loadTypeForm } from "../form-page";
import { TypeForm } from "../TypeForm";

export const dynamic = "force-dynamic";

const listPath = "/admin/membership/types";

type Params = { typeId: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const t = await getTranslations("membershipTypes");
  const data = await loadTypeForm((await params).typeId);
  return { title: data?.type ? t("editTitle", { name: data.type.name }) : t("edit") };
}

// Edit membership type (P1-01): the add form filled in, plus Retire. A retired or unknown type answers not found.
export default async function EditMembershipTypePage({ params }: { params: Promise<Params> }) {
  const { typeId } = await params;
  const data = await loadTypeForm(typeId);
  if (!data?.type) notFound();
  const t = await getTranslations("membershipTypes");
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("editTitle", { name: data.type.name })}</h1>
      </div>
      <TypeForm key={data.type.updatedAt.toISOString()} id={data.type.id} name={data.type.name} values={data.values} today={data.today} fiscalYearStart={data.fiscalYearStart} />
    </SignedInShell>
  );
}
