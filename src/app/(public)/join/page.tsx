import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatMoney } from "@/lib/format";
import { joinFormToken, listApplicationFields, listMembershipTypes, type MembershipType } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { Alert } from "@/ui";
import { clubBranding, PublicPage } from "../../PublicPage";
import { JoinForm, type JoinType } from "./JoinForm";

// Reads the club's types and questions on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("join");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("myarc") }) };
}

// The public application form (P1-03, docs/specs/join-form.md).
export default async function JoinPage() {
  const t = await getTranslations("join");
  const tTypes = await getTranslations("membershipTypes");
  const branding = await clubBranding();
  const term = (type: MembershipType) => {
    if (type.termMonths === null) return tTypes("neverExpires");
    if (type.renewalModel === "anniversary") return tTypes("termAnniversary", { months: type.termMonths });
    const years = type.termMonths / 12;
    return type.renewalModel === "calendar_year" ? tTypes("termCalendar", { years }) : tTypes("termFiscal", { years });
  };
  const offered: JoinType[] = branding
    ? await withClub(branding.clubId, async (tx) => {
        if (!(await isModuleOn(tx, "membership"))) return [];
        const list = await listMembershipTypes(tx);
        const types = await Promise.all(
          list.map(async (type) => ({
            id: type.id,
            name: type.name,
            details: [
              t("typeDetails", { price: type.priceCents === 0 ? tTypes("free") : formatMoney(type.priceCents), term: term(type) }),
              type.eligibilityNotes && t("typeEligibility", { notes: type.eligibilityNotes }),
            ]
              .filter(Boolean)
              .join(" "),
            fields: (await listApplicationFields(tx, type.id)).map(({ id, label, helpText, kind, choices, required }) => ({ id, label, helpText, kind, choices, required })),
          })),
        );
        // Until the form asks the club's questions, a type with a required one can't be applied for here.
        return types.filter((type) => !type.fields.some((field) => field.required));
      })
    : [];
  return (
    <PublicPage branding={branding}>
      {offered.length ? (
        <JoinForm types={offered} token={joinFormToken()} clubName={branding?.name ?? ""} />
      ) : (
        <>
          <h1 className="ma-title-1">{t("title")}</h1>
          <Alert tone="info" title={t("closed")} />
        </>
      )}
    </PublicPage>
  );
}
