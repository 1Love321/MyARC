"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { setRosterPreference } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { viewer } from "../../viewer";

/** Saves what the signed-in person hides from other members on the roster: only their own choices. */
export async function saveRosterPrivacyForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      // With the directory module off the page answers not found, so a save changes nothing.
      if (!(await isModuleOn(tx, "directory"))) return "error=failed";
      await setRosterPreference(tx, person.id, person.id, {
        hideEmail: form.get("hideEmail") === "yes",
        hidePhone: form.get("hidePhone") === "yes",
        hideAddress: form.get("hideAddress") === "yes",
      });
      return `saved=${Date.now()}`;
    });
  } catch {
    result = "error=failed";
  }
  // A second save would otherwise come back to the first one's cached page.
  revalidatePath("/account/roster");
  redirect(`/account/roster?${result}`);
}
