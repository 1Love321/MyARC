"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { saveStrongSignIn, StrongSignInSettingsError } from "@/lib/auth/strong-settings";
import { viewer } from "../../viewer";

/** Saves who needs strong sign-in from the admin screen, then reloads it with the result. */
export async function saveStrongSignInForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result: string;
  try {
    const { changed } = await withClub(clubId, (tx) =>
      saveStrongSignIn(tx, clubId, person.id, { roles: form.getAll("role").map(String), positions: form.getAll("position").map(String) }),
    );
    result = changed ? "saved=1" : "saved=unchanged";
  } catch (error) {
    // Each refusal has its own message; any other failure gets the general one. None changes anything.
    result = `error=${error instanceof StrongSignInSettingsError ? error.reason : "failed"}`;
  }
  redirect(`/admin/strong-sign-in?${result}`);
}
