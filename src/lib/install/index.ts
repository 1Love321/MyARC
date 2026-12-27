// The installer (P0-03): while the install has no club, install() creates it, its settings and
// its first administrator in one transaction, auditing each step; afterwards it refuses.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { person, role } from "@/db";
import { AlreadyInstalledError, installedClubId, withNewClub } from "@/db/install";
import { recordAudit } from "@/lib/audit";
import { createUserForPersonIn } from "@/lib/auth";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { writeSetting } from "@/lib/settings";
import { ENTITY_TYPES, LOGO_MAX_BYTES, LOGO_TYPES, US_STATES } from "@/lib/settings/club-values";
import { settingRegistry } from "@/lib/settings/registry";

export type InstallState = "needs-install" | "installed";

/** The install's club: the one club every request is for (sign-in uses it too). Null before installing. */
export { installedClubId };

/** Whether the installer may still run. */
export async function installState(): Promise<InstallState> {
  return (await installedClubId()) ? "installed" : "needs-install";
}

// The first bytes each accepted logo type starts with, so the type can't be claimed falsely.
const SIGNATURES: Record<(typeof LOGO_TYPES)[number], (bytes: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

const text = (max: number) => z.string().trim().min(1).max(max);
const color = z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((c) => c.toLowerCase())]).nullish();

const schema = z.object({
  clubName: text(200),
  state: z.enum(US_STATES),
  entityType: z.enum(ENTITY_TYPES),
  timeZone: settingRegistry["club.timeZone"].schema,
  fiscalYearStart: z.number().int().min(1).max(12),
  primaryColor: color,
  secondaryColor: color,
  logo: z
    .object({ type: z.enum(LOGO_TYPES), data: z.base64(), alt: text(200) })
    .superRefine((logo, ctx) => {
      const bytes = Buffer.from(logo.data, "base64");
      if (bytes.length > LOGO_MAX_BYTES) ctx.addIssue({ code: "too_big", origin: "file", maximum: LOGO_MAX_BYTES, message: "Logo too big" });
      else if (!SIGNATURES[logo.type](bytes)) ctx.addIssue({ code: "custom", message: "Logo bytes don't match its type" });
    })
    .nullish(),
  adminName: text(200),
  adminEmail: z.string().trim().pipe(z.email().max(254)),
});

/** The wizard's answers. */
export type InstallInput = {
  [K in keyof z.input<typeof schema>]?: unknown;
};
export type InstallField = keyof z.input<typeof schema> | "logoAlt";
export type InstallFieldError = { field: InstallField; code: "required" | "invalid" | "tooBig" };
export type InstallResult =
  | { ok: true; clubId: string; personId: string }
  | { ok: false; reason: "invalid"; errors: InstallFieldError[] }
  | { ok: false; reason: "already-installed" };

// Too long text or too big a file; a number out of range is just invalid.
const tooBig = (issue: z.core.$ZodIssue) => issue.code === "too_big" && (issue.origin === "string" || issue.origin === "file");

function fieldErrors(input: Record<string, unknown>, error: z.ZodError): InstallFieldError[] {
  const errors: InstallFieldError[] = [];
  for (const issue of error.issues) {
    const [first, second] = issue.path;
    const field = (first === "logo" && second === "alt" ? "logoAlt" : String(first)) as InstallField;
    if (errors.some((e) => e.field === field)) continue;
    const value = field === "logoAlt" ? (input.logo as { alt?: unknown }).alt : input[field];
    const blank = value === undefined || value === null || (typeof value === "string" && value.trim() === "");
    errors.push({ field, code: blank ? "required" : tooBig(issue) ? "tooBig" : "invalid" });
  }
  return errors;
}

/** Checks the answers as install() does, without writing anything; the wizard checks each step with it. */
export function validateInstall(input: InstallInput): InstallFieldError[] {
  const parsed = schema.safeParse(input);
  return parsed.success ? [] : fieldErrors(input, parsed.error);
}

/** Creates the club and its first administrator, or says why it didn't. */
export async function install(input: InstallInput): Promise<InstallResult> {
  if ((await installState()) === "installed") return { ok: false, reason: "already-installed" };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid", errors: fieldErrors(input, parsed.error) };
  const answers = parsed.data;
  const actor = "system";
  try {
    return await withNewClub(answers.clubName, async (tx, clubId) => {
      await recordAudit(tx, { actor, action: "club.create", targetType: "club", targetId: clubId, after: { name: answers.clubName } });
      await writeSetting(tx, clubId, "club.state", answers.state, actor);
      await writeSetting(tx, clubId, "club.entityType", answers.entityType, actor);
      await writeSetting(tx, clubId, "club.timeZone", answers.timeZone, actor);
      await writeSetting(tx, clubId, "club.fiscalYearStart", answers.fiscalYearStart, actor);
      await writeSetting(tx, clubId, "club.colors", { primary: answers.primaryColor ?? "", secondary: answers.secondaryColor ?? "" }, actor);
      if (answers.logo) await writeSetting(tx, clubId, "club.logo", answers.logo, actor);
      await seedDefaultRoles(tx, actor);

      const [admin] = await tx
        .insert(person)
        .values({ clubId, name: answers.adminName, email: answers.adminEmail })
        .returning({ id: person.id });
      const personId = admin!.id;
      await recordAudit(tx, {
        actor, action: "person.create", targetType: "person", targetId: personId,
        after: { name: answers.adminName, email: answers.adminEmail },
      });
      const userId = await createUserForPersonIn(tx, clubId, personId);
      await recordAudit(tx, { actor, action: "user.create", targetType: "user", targetId: userId, after: { personId } });
      const [administrator] = await tx
        .select({ id: role.id })
        .from(role)
        .where(and(eq(role.clubId, clubId), eq(role.key, "administrator")));
      await grantRole(tx, actor, administrator!.id, { person: personId });
      await recordAudit(tx, { actor, action: "install.complete", targetType: "club", targetId: clubId });
      return { ok: true, clubId, personId };
    });
  } catch (error) {
    if (error instanceof AlreadyInstalledError) return { ok: false, reason: "already-installed" };
    throw error;
  }
}
