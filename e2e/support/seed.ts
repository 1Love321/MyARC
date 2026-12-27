// Prepares the database for the sign-in tests: the club the install serves, its address and a
// transport that delivers to the local mail capture server. Sample data only.
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { club, person, role, setting, verification, withClub } from "../../src/db/index.ts";
import { migrate } from "../../src/db/migrate.ts";
import { createUserForPerson } from "../../src/lib/auth/index.ts";
import { installedClubId } from "../../src/lib/install/index.ts";
import { grantRole, seedDefaultRoles } from "../../src/lib/permissions/index.ts";
import { setSetting } from "../../src/lib/settings/index.ts";
import { saveUpload } from "../../src/lib/uploads/index.ts";
import { MAIL_SMTP_PORT } from "./mail-capture.ts";

export async function seedClub(address: string): Promise<string> {
  await migrate();
  let clubId = await installedClubId();
  if (!clubId) {
    clubId = randomUUID();
    await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId!, name: "Sample Radio Club" }));
  }
  await withClub(clubId, (tx) => seedDefaultRoles(tx, "system"));
  await setSetting(clubId, "club.address", address);
  // Only the container can write to the uploads volume; the app and the tests share this folder.
  await setSetting(clubId, "uploads.path", join(tmpdir(), "myarc-e2e-uploads"));
  await setSetting(clubId, "email.transport", "smtp");
  await setSetting(clubId, "email.smtp", { host: "127.0.0.1", port: MAIL_SMTP_PORT, secure: false, username: "" });
  await setSetting(clubId, "email.smtpPassword", "");
  await setSetting(clubId, "email.from", { name: "Sample Radio Club", address: "club@example.org" });
  return clubId;
}

/** A new person who can sign in, optionally granted one of the default roles; returns their email address. */
export async function addMember(clubId: string, roleKey?: string): Promise<string> {
  const email = `n0call-${randomUUID()}@example.org`;
  const [row] = await withClub(clubId, (tx) => tx.insert(person).values({ clubId, name: "Sample Member", email }).returning());
  await createUserForPerson(clubId, row!.id);
  if (roleKey) {
    await withClub(clubId, async (tx) => {
      const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, roleKey)));
      await grantRole(tx, "system", found!.id, { person: row!.id });
    });
  }
  return email;
}

/** Makes the member's current sign-in code run out now. */
export async function expireCode(clubId: string, email: string): Promise<void> {
  await withClub(clubId, (tx) =>
    tx.update(verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(verification.identifier, `sign-in-otp-${email}`)),
  );
}

/** The club's name, as the page shows it. */
export async function clubNameOf(clubId: string): Promise<string> {
  const [row] = await withClub(clubId, (tx) => tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)));
  return row!.name;
}

/** Gives the club a logo: a teal circle on a transparent ground, 64 by 24 pixels. */
export async function setClubLogo(clubId: string): Promise<void> {
  const file = await withClub(clubId, (tx) => saveUpload(tx, clubId, "logo", Buffer.from(SAMPLE_LOGO, "base64"), "image/png"));
  await setSetting(clubId, "club.logo", { file, type: "image/png", alt: "Sample Radio Club" });
}

/** Removes the club's logo: no row means no logo, as before the installer stored one. */
export async function clearClubLogo(clubId: string): Promise<void> {
  await withClub(clubId, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, "club.logo"))));
}

const SAMPLE_LOGO = "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAYCAYAAABKtPtEAAAAcklEQVR4nO2SQQrAIAwEfUGf6MX/v6GSQyEIpVWThmZ3wKvuDJZCyBRHbWf0hk8R4acTvdGFN+JpQ6zIp4mwI58iAnQAC/kxguWd1tsYgAEYwEdePxQtyx/AAAwQG+B3QMsL8AEEaPkLaHkNrPgdcMLZ6VanUoPL2AaWAAAAAElFTkSuQmCC";

/** Puts the club's branding back as the other tests expect it: its name, no call sign, colors or logo. */
export async function resetBranding(clubId: string): Promise<void> {
  await withClub(clubId, async (tx) => {
    await tx.update(club).set({ name: "Sample Radio Club" }).where(eq(club.id, clubId));
    for (const key of ["club.callSign", "club.colors", "club.logo"]) {
      await tx.delete(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, key)));
    }
  });
}

/** The sample logo's bytes, for uploading through a form. */
export const sampleLogo = (): Buffer => Buffer.from(SAMPLE_LOGO, "base64");
