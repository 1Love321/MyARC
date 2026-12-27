"use server";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { ModuleError, saveModuleSwitches } from "@/lib/modules";
import { viewer } from "../viewer";

/** Saves the module switches from the admin page; refused, and nothing changed, without admin.settings. */
export async function saveModules(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result = "saved=1";
  try {
    await withClub(clubId, (tx) => saveModuleSwitches(tx, person.id, form.getAll("module").map(String)));
  } catch (error) {
    // A lost permission and any other failure get different messages; both change nothing.
    result = error instanceof ModuleError ? "error=forbidden" : "error=1";
  }
  redirect(`/admin?${result}`);
}
