"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { setRosterVisibility, type RosterVisibility } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { ROSTER_FIELDS } from "@/lib/settings/club-values";
import { viewer } from "../../viewer";

/** Saves who sees each roster field; refused, and nothing changed, without membership.manage. */
export async function saveRosterVisibilityForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const visibility = Object.fromEntries(ROSTER_FIELDS.map((field) => [field, String(form.get(field) ?? "")])) as RosterVisibility;
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "error=forbidden";
      await setRosterVisibility(tx, person.id, visibility);
      return "saved=1";
    });
  } catch {
    // A refused map and any other failure both change nothing.
    result = "error=failed";
  }
  redirect(`/admin/roster?${result}`);
}
