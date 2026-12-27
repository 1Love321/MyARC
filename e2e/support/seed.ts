// Prepares the database for the sign-in tests: the club the install serves, its address and a
// transport that delivers to the local mail capture server. Sample data only.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { club, person, verification, withClub } from "../../src/db/index.ts";
import { migrate } from "../../src/db/migrate.ts";
import { createUserForPerson } from "../../src/lib/auth/index.ts";
import { installedClubId } from "../../src/lib/install/index.ts";
import { setSetting } from "../../src/lib/settings/index.ts";
import { MAIL_SMTP_PORT } from "./mail-capture.ts";

export async function seedClub(address: string): Promise<string> {
  await migrate();
  let clubId = await installedClubId();
  if (!clubId) {
    clubId = randomUUID();
    await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId!, name: "Sample Radio Club" }));
  }
  await setSetting(clubId, "club.address", address);
  await setSetting(clubId, "email.transport", "smtp");
  await setSetting(clubId, "email.smtp", { host: "127.0.0.1", port: MAIL_SMTP_PORT, secure: false, username: "" });
  await setSetting(clubId, "email.smtpPassword", "");
  await setSetting(clubId, "email.from", { name: "Sample Radio Club", address: "club@example.org" });
  return clubId;
}

/** A new person who can sign in; returns their email address. */
export async function addMember(clubId: string): Promise<string> {
  const email = `n0call-${randomUUID()}@example.org`;
  const [row] = await withClub(clubId, (tx) => tx.insert(person).values({ clubId, name: "Sample Member", email }).returning());
  await createUserForPerson(clubId, row!.id);
  return email;
}

/** Makes the member's current sign-in code run out now. */
export async function expireCode(clubId: string, email: string): Promise<void> {
  await withClub(clubId, (tx) =>
    tx.update(verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(verification.identifier, `sign-in-otp-${email}`)),
  );
}

/** Gives the club a logo: a 4 by 1 pixel teal PNG. */
export async function setClubLogo(clubId: string): Promise<void> {
  const sample = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAADUlEQVR4nGPgiUuGIwATgwM1Pb/ZcQAAAABJRU5ErkJggg==";
  await setSetting(clubId, "club.logo", { type: "image/png", data: sample, alt: "Sample Radio Club" });
}
