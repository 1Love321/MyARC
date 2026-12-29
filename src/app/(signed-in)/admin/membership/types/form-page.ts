import { withClub, type ClubTransaction } from "@/db";
import { clubDate, getMembershipType, type MembershipType } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { viewer } from "../../../viewer";
import type { TypeFormValues } from "./form-values";
import { centsToText } from "./price";

/** What the add and edit pages need: null without membership.manage, or when the type to edit isn't an offered type of the club. */
export async function loadTypeForm(typeId?: string): Promise<{ type: MembershipType | null; values: TypeFormValues; today: string; fiscalYearStart: number } | null> {
  const { clubId, person } = await viewer();
  return withClub(clubId, async (tx: ClubTransaction) => {
    if (!(await can(tx, person.id, "membership.manage"))) return null;
    const type = typeId ? await getMembershipType(tx, typeId) : null;
    if (typeId && (!type || type.retiredAt)) return null;
    // The preview's "today" is the club's date, as termForClub counts it.
    const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
    const fiscalYearStart = await readSetting(tx, clubId, "club.fiscalYearStart");
    const values: TypeFormValues = type
      ? {
          name: type.name,
          price: centsToText(type.priceCents),
          renewalModel: type.renewalModel,
          termMonths: type.termMonths === null ? "12" : String(type.termMonths),
          neverExpires: type.termMonths === null,
          proration: type.proration,
          votes: type.votes,
          householdAllowed: type.householdAllowed,
          eligibilityNotes: type.eligibilityNotes,
          approvalMode: type.approvalMode,
        }
      : { name: "", price: "", renewalModel: "calendar_year", termMonths: "12", neverExpires: false, proration: "none", votes: true, householdAllowed: false, eligibilityNotes: "", approvalMode: "manual" };
    return { type, values, today, fiscalYearStart };
  });
}
