// Strong sign-in (P0-07, docs/specs/strong-sign-in.md): who needs a passkey or authenticator app,
// what they have, and which Better Auth requests make a session strong or are refused without one.
import { and, count, eq, inArray } from "drizzle-orm";
import { passkey, position, twoFactor, type ClubTransaction } from "@/db";
import { rolesOf } from "@/lib/permissions";
import { heldPositions } from "@/lib/positions/held";
import { readSetting } from "@/lib/settings";

/** True when a role in auth.strongSignIn reaches the person, or they hold a position it names today. */
export async function needsStrongSignIn(tx: ClubTransaction, clubId: string, personId: string): Promise<boolean> {
  const wanted = await readSetting(tx, clubId, "auth.strongSignIn");
  if (wanted.roles.length > 0) {
    const roles = await rolesOf(tx, personId);
    if (roles.some((key) => wanted.roles.includes(key))) return true;
  }
  if (wanted.positions.length === 0) return false;
  const { positions: held } = await heldPositions(tx, personId);
  if (held.length === 0) return false;
  const names = new Set(wanted.positions.map((name) => name.trim().toLowerCase()));
  const rows = await tx
    .select({ name: position.name })
    .from(position)
    .where(and(eq(position.clubId, clubId), inArray(position.id, held)));
  return rows.some((row) => names.has(row.name.trim().toLowerCase()));
}

/** A person's strong factors: how many passkeys, and whether their authenticator app is on. */
export interface Factors {
  passkeys: number;
  app: boolean;
}

export async function factorsOf(tx: ClubTransaction, clubId: string, userId: string): Promise<Factors> {
  const [keys] = await tx
    .select({ n: count() })
    .from(passkey)
    .where(and(eq(passkey.clubId, clubId), eq(passkey.userId, userId)));
  const [app] = await tx
    .select({ verified: twoFactor.verified })
    .from(twoFactor)
    .where(and(eq(twoFactor.clubId, clubId), eq(twoFactor.userId, userId)));
  return { passkeys: keys?.n ?? 0, app: app?.verified === true };
}

/** Better Auth routes MyARC doesn't use; one would hand out the app's secret to any session. */
export const REFUSED_PATHS = new Set(["/two-factor/get-totp-uri", "/two-factor/send-otp", "/two-factor/verify-otp"]);

/** Routes that change a person's factors: refused while they need strong sign-in, have a factor and their session isn't strong. */
export const GUARDED_PATHS = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/delete-passkey",
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
]);

/** Routes that can make the request's session strong. */
export const STEP_UP_PATHS = new Set(["/passkey/verify-registration", "/two-factor/verify-totp", "/two-factor/verify-backup-code"]);

/**
 * Whether a successful request to a step-up route makes the session strong, given the person's
 * factors before it (null without a session). Using the app or a backup code does; adding a
 * passkey or turning the app on does only for the person's first factor.
 */
export function stepsUp(path: string, before: Factors | null): boolean {
  const none = before !== null && before.passkeys === 0 && !before.app;
  if (path === "/passkey/verify-registration") return none;
  if (path === "/two-factor/verify-totp") return before === null || before.app || none;
  if (path === "/two-factor/verify-backup-code") return before === null || before.app;
  return false;
}
