"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { MembershipError, updateMemberRecord, type LicenseClass } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";

/** Saves the license and ARRL details; refused, and nothing changed, without membership.manage. */
export async function saveMemberRecord(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const personId = String(form.get("personId") ?? "");
  const answers = {
    callSign: String(form.get("callSign") ?? ""),
    licenseClass: String(form.get("licenseClass") ?? ""),
    licenseExpiresOn: String(form.get("licenseExpiresOn") ?? ""),
    arrlMember: form.get("arrlMember") === "yes",
    arrlExpiresOn: String(form.get("arrlExpiresOn") ?? ""),
  };
  // Unticking ARRL membership clears its expiry, whatever the date field still holds.
  if (!answers.arrlMember) answers.arrlExpiresOn = "";
  let result: "saved" | "forbidden" | "failed" | MembershipError;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      await updateMemberRecord(tx, person.id, personId, { ...answers, licenseClass: (answers.licenseClass === "none" ? null : answers.licenseClass || null) as LicenseClass | null });
      return "saved";
    });
  } catch (error) {
    // A refused value and any other failure both change nothing.
    result = error instanceof MembershipError ? error : "failed";
  }
  const page = `/membership/members/${encodeURIComponent(personId)}`;
  if (result === "saved") redirect(`${page}?saved`);
  // The edit page answers not found without membership.manage, so a lost permission goes back to the member page.
  if (result === "forbidden") redirect(page);
  const error = result === "failed" || result.field === "personId" ? "failed" : `${result.field}.${result.code}`;
  redirect(`${page}/edit?${new URLSearchParams({ ...answers, arrlMember: answers.arrlMember ? "yes" : "", error })}`);
}
