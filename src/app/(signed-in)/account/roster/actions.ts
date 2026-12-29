"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { setRosterPreference } from "@/lib/membership";
import { viewer } from "../../viewer";

/** Saves what the signed-in person hides from other members on the roster: only their own choices. */
export async function saveRosterPrivacyForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result: string;
  try {
    await withClub(clubId, (tx) =>
      setRosterPreference(tx, person.id, person.id, {
        hideEmail: form.get("hideEmail") === "yes",
        hidePhone: form.get("hidePhone") === "yes",
        hideAddress: form.get("hideAddress") === "yes",
      }),
    );
    result = "saved=1";
  } catch {
    result = "error=failed";
  }
  redirect(`/account/roster?${result}`);
}
