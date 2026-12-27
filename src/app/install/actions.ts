"use server";
// The first-run wizard's server action (P0-03); the screens come with #18.
import { install, type InstallResult } from "@/lib/install";

/** Installs from the wizard's form: text fields by name, and the logo as an uploaded file. */
export async function installClub(_previous: InstallResult | null, form: FormData): Promise<InstallResult> {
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
  return install({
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
  });
}
