"use server";
import { headers } from "next/headers";
import { withClub } from "@/db";
import { installedClubId } from "@/lib/install";
import { applicationStatusUrl } from "@/lib/membership/notify";
import {
  ApplicationError,
  getApplication,
  checkJoinSpam,
  joinFormToken,
  lookupCallSign,
  recordJoinAccepted,
  submitJoinApplication,
  type CallSignLookup,
} from "@/lib/membership";

/** The license on file for a call sign, for filling the form in. FCC data is public. */
export async function lookUp(callSign: string): Promise<CallSignLookup> {
  const clubId = await installedClubId();
  if (!clubId || typeof callSign !== "string") return { found: false };
  return withClub(clubId, (tx) => lookupCallSign(tx, callSign));
}

/** The FCC operator classes, by the names the form offers and lookupCallSign returns. */
const LICENSE_CLASS_NAMES = ["Technician", "General", "Amateur Extra", "Advanced", "Novice", "Technician Plus"];

export type JoinInput = {
  membershipTypeId: string;
  callSign: string;
  name: string;
  email: string;
  licenseClass: string;
  licenseExpiresOn: string;
  answers: Record<string, string | boolean>;
  token: string;
  website: string;
};

export type JoinResult =
  | { ok: true; emailed: boolean; payUrl?: string; dueCents?: number }
  | { ok: false; field: string; code: string; problems?: { fieldId: string; code: string }[]; token?: string };

/** Sends the application, after spam checks that ask nothing; a filled hidden field gets a confirmation and nothing is stored. */
export async function sendApplication(given: JoinInput): Promise<JoinResult> {
  // A public action: anything may arrive, so every value is read as text or left empty.
  const input = (given && typeof given === "object" ? given : {}) as Partial<JoinInput>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const clubId = await installedClubId();
  if (!clubId) return { ok: false, field: "club", code: "closed" };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const spam = checkJoinSpam({ token: input.token, website: input.website, ip });
  if (spam === "honeypot") return { ok: true, emailed: true };
  if (spam === "expired") return { ok: false, field: "form", code: "expired", token: joinFormToken() };
  if (spam !== "ok") return { ok: false, field: "form", code: spam };
  // The form offers the FCC's class names only; anything else is refused rather than stored.
  if (text(input.licenseClass) && !LICENSE_CLASS_NAMES.includes(text(input.licenseClass))) return { ok: false, field: "licenseClass", code: "unknown" };
  try {
    const { id, emailed } = await submitJoinApplication(clubId, {
      membershipTypeId: text(input.membershipTypeId),
      name: text(input.name),
      email: text(input.email),
      callSign: text(input.callSign),
      licenseClass: text(input.licenseClass),
      licenseExpiresOn: text(input.licenseExpiresOn),
      answers: input.answers && typeof input.answers === "object" && !Array.isArray(input.answers) ? input.answers : {},
    });
    recordJoinAccepted(ip);
    // An application waiting for payment links straight to its status page to pay (docs/specs/application-checkout.md).
    const found = await withClub(clubId, (tx) => getApplication(tx, id));
    if (found?.status !== "waiting_for_payment") return { ok: true, emailed };
    const url = new URL(await applicationStatusUrl(clubId, id));
    return { ok: true, emailed, payUrl: `${url.pathname}${url.search}`, dueCents: found.priceCents ?? 0 };
  } catch (error) {
    if (!(error instanceof ApplicationError)) throw error;
    return { ok: false, field: error.field, code: error.code, problems: error.problems };
  }
}
