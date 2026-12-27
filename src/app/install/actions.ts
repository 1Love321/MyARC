"use server";
// The first-run wizard's server actions (P0-03).
import { cookies } from "next/headers";
import { install, validateInstall, type InstallFieldError, type InstallInput, type InstallResult } from "@/lib/install";

/** The wizard's answers from its form: text fields by name, and the logo as an uploaded file. */
async function answersFrom(form: FormData): Promise<InstallInput> {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : undefined;
  };
  const month = field("fiscalYearStart")?.trim();
  const file = form.get("logo");
  const logo =
    file instanceof File && file.size > 0
      ? { type: file.type, data: Buffer.from(await file.arrayBuffer()).toString("base64"), alt: field("logoAlt") ?? "" }
      : undefined;
  return {
    clubName: field("clubName"),
    state: field("state"),
    entityType: field("entityType"),
    timeZone: field("timeZone"),
    fiscalYearStart: month ? Number(month) : undefined,
    primaryColor: field("primaryColor"),
    secondaryColor: field("secondaryColor"),
    logo,
    adminName: field("adminName"),
    adminEmail: field("adminEmail"),
  };
}

/** Installs from the wizard's form and signs the new administrator in with a cookie; the token never reaches the browser's script. */
export async function installClub(_previous: InstallResult | null, form: FormData): Promise<InstallResult> {
  const outcome = await install(await answersFrom(form));
  if (!outcome.ok) return outcome;
  const { sessionCookie, ...result } = outcome;
  (await cookies()).set(sessionCookie.name, sessionCookie.value, sessionCookie.options);
  return result;
}

/** Checks the wizard's answers so far without installing; the wizard keeps the current step's errors. */
export async function checkInstall(form: FormData): Promise<InstallFieldError[]> {
  return validateInstall(await answersFrom(form));
}
