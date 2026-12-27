// Saves the club's branding from the admin area (P0-06, docs/specs/branding.md): name, call sign,
// colors and logo. Only changed values are written, each with its audit entry.
import { eq } from "drizzle-orm";
import { club, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { can } from "../permissions/index.ts";
import { readSetting, writeSetting } from "../settings/index.ts";
import type { LOGO_TYPES } from "../settings/club-values.ts";
import { checkUpload, saveUpload, UploadError } from "../uploads/index.ts";

/** Checked by checkUpload before the cast. */
type LogoType = (typeof LOGO_TYPES)[number];

export type BrandingInput = {
  clubName: string;
  callSign: string;
  primary: string;
  secondary: string;
  /** A new logo; leave out to keep the current one. */
  logo?: { bytes: Buffer; type: string } | undefined;
  logoAlt: string;
};
export type BrandingField = "clubName" | "callSign" | "primary" | "secondary" | "logo" | "logoAlt";
export type BrandingFieldError = { field: BrandingField; code: "required" | "invalid" | "tooBig" | "type" | "empty" };
export type BrandingResult = { ok: true } | { ok: false; errors: BrandingFieldError[] };

/** Thrown when the person may not change club settings; nothing is changed. */
export class BrandingError extends Error {
  constructor() {
    super("Changing branding needs the admin.settings permission");
    this.name = "BrandingError";
  }
}

const HEX = /^#[0-9a-f]{6}$/;
// Letters, digits and portable suffixes such as /P; 3 to 12 characters.
const CALL_SIGN = /^[A-Z0-9]+(\/[A-Z0-9]+)?$/;

export async function saveBranding(tx: ClubTransaction, clubId: string, personId: string, input: BrandingInput): Promise<BrandingResult> {
  if (!(await can(tx, personId, "admin.settings"))) throw new BrandingError();
  const name = input.clubName.trim();
  const callSign = input.callSign.trim().toUpperCase();
  const [primary, secondary] = [input.primary, input.secondary].map((c) => c.trim().toLowerCase()) as [string, string];
  const alt = input.logoAlt.trim();
  const current = await readSetting(tx, clubId, "club.logo");

  const errors: BrandingFieldError[] = [];
  if (!name) errors.push({ field: "clubName", code: "required" });
  else if (name.length > 200) errors.push({ field: "clubName", code: "tooBig" });
  if (callSign && (!CALL_SIGN.test(callSign) || callSign.length < 3 || callSign.length > 12)) errors.push({ field: "callSign", code: "invalid" });
  if (primary && !HEX.test(primary)) errors.push({ field: "primary", code: "invalid" });
  if (secondary && !HEX.test(secondary)) errors.push({ field: "secondary", code: "invalid" });
  if (input.logo) {
    try {
      checkUpload("logo", input.logo.bytes, input.logo.type);
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      errors.push({ field: "logo", code: error.code });
    }
  }
  if ((input.logo || current) && !alt) errors.push({ field: "logoAlt", code: "required" });
  else if (alt.length > 200) errors.push({ field: "logoAlt", code: "tooBig" });
  if (errors.length) return { ok: false, errors };

  const [row] = await tx.select({ name: club.name }).from(club).where(eq(club.id, clubId));
  if (row && row.name !== name) {
    await tx.update(club).set({ name }).where(eq(club.id, clubId));
    await recordAudit(tx, { actor: personId, action: "club.rename", targetType: "club", targetId: clubId, before: { name: row.name }, after: { name } });
  }
  if ((await readSetting(tx, clubId, "club.callSign")) !== callSign) await writeSetting(tx, clubId, "club.callSign", callSign, personId);
  const colors = await readSetting(tx, clubId, "club.colors");
  if (colors.primary !== primary || colors.secondary !== secondary) await writeSetting(tx, clubId, "club.colors", { primary, secondary }, personId);
  if (input.logo) {
    const file = await saveUpload(tx, clubId, "logo", input.logo.bytes, input.logo.type);
    await writeSetting(tx, clubId, "club.logo", { file, type: input.logo.type as LogoType, alt }, personId);
  } else if (current && current.alt !== alt) {
    await writeSetting(tx, clubId, "club.logo", { ...current, alt }, personId);
  }
  return { ok: true };
}
