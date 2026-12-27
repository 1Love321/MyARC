// The admin screen for auth.strongSignIn (docs/specs/strong-sign-in-settings.md): the club's roles and
// positions to choose from, and saving the choice. Web app only.
import { asc, eq } from "drizzle-orm";
import { position, role, type ClubTransaction } from "@/db";
import { can, defaultRolePermissions } from "@/lib/permissions";
import { readSetting, writeSetting } from "@/lib/settings";

/** The role that always needs strong sign-in (P0-07). */
export const ALWAYS_STRONG_ROLE = "administrator";

export type StrongSignInRefusal = "forbidden" | "administrator" | "unknown";

/** A save that was refused; `reason` says why. Nothing was changed. */
export class StrongSignInSettingsError extends Error {
  override name = "StrongSignInSettingsError";
  constructor(readonly reason: StrongSignInRefusal) {
    super(`The strong sign-in settings were not saved: ${reason}.`);
  }
}

export interface StrongSignInChoice {
  /** A role key or a position name. */
  value: string;
  /** The role's own name (null for built-in roles, which the screen translates); the position's name. */
  name: string | null;
  checked: boolean;
  /** Named in the saved setting but no longer a role or position of the club. */
  missing: boolean;
}

export interface StrongSignInView {
  roles: StrongSignInChoice[];
  positions: StrongSignInChoice[];
}

const fold = (name: string) => name.trim().toLowerCase();

async function clubChoices(tx: ClubTransaction, clubId: string) {
  const rows = await tx.select({ key: role.key, name: role.name }).from(role).where(eq(role.clubId, clubId)).orderBy(asc(role.createdAt), asc(role.key));
  // Built-in roles in their usual order, then the club's own in the order they were made.
  const builtIn = Object.keys(defaultRolePermissions);
  const rank = (key: string) => (builtIn.includes(key) ? builtIn.indexOf(key) : builtIn.length);
  const roles = rows.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row.key) - rank(b.row.key) || a.index - b.index).map(({ row }) => row);
  const positions = await tx.select({ name: position.name }).from(position).where(eq(position.clubId, clubId)).orderBy(asc(position.name));
  return { roles, positions };
}

/** The roles (administrator left out: it is always on) and positions to show, with what the setting names. */
export async function readStrongSignInView(tx: ClubTransaction, clubId: string): Promise<StrongSignInView> {
  const saved = await readSetting(tx, clubId, "auth.strongSignIn");
  const club = await clubChoices(tx, clubId);
  const roleKeys = new Set(club.roles.map((r) => r.key));
  const roles: StrongSignInChoice[] = club.roles
    .filter((r) => r.key !== ALWAYS_STRONG_ROLE)
    .map((r) => ({ value: r.key, name: r.name, checked: saved.roles.includes(r.key), missing: false }));
  for (const key of saved.roles) {
    if (key !== ALWAYS_STRONG_ROLE && !roleKeys.has(key)) roles.push({ value: key, name: null, checked: true, missing: true });
  }
  const wanted = new Set(saved.positions.map(fold));
  const positionNames = new Set(club.positions.map((p) => fold(p.name)));
  const positions: StrongSignInChoice[] = club.positions.map((p) => ({ value: p.name, name: p.name, checked: wanted.has(fold(p.name)), missing: false }));
  for (const name of saved.positions) {
    if (!positionNames.has(fold(name))) positions.push({ value: name, name, checked: true, missing: true });
  }
  return { roles, positions };
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

/**
 * Saves the roles and positions that need strong sign-in, in the caller's withClub transaction; writeSetting
 * records the audit entry. Refuses without admin.settings, without the administrator role, or with a choice
 * that is neither the club's nor already saved. Writes nothing when the choice is unchanged.
 */
export async function saveStrongSignIn(
  tx: ClubTransaction,
  clubId: string,
  personId: string,
  input: { roles: string[]; positions: string[] },
): Promise<{ changed: boolean }> {
  if (!(await can(tx, personId, "admin.settings"))) throw new StrongSignInSettingsError("forbidden");
  const roles = [...new Set(input.roles.map((key) => key.trim()).filter(Boolean))];
  if (!roles.includes(ALWAYS_STRONG_ROLE)) throw new StrongSignInSettingsError("administrator");
  const saved = await readSetting(tx, clubId, "auth.strongSignIn");
  const club = await clubChoices(tx, clubId);
  const knownRoles = new Set([...club.roles.map((r) => r.key), ...saved.roles]);
  if (roles.some((key) => !knownRoles.has(key))) throw new StrongSignInSettingsError("unknown");
  // Positions are stored by the club's spelling; a saved name the club no longer has keeps its own.
  const canonical = new Map<string, string>();
  for (const name of saved.positions) canonical.set(fold(name), name.trim());
  for (const p of club.positions) canonical.set(fold(p.name), p.name);
  const positions: string[] = [];
  for (const name of input.positions) {
    const found = canonical.get(fold(name));
    if (found === undefined) throw new StrongSignInSettingsError("unknown");
    if (!positions.includes(found)) positions.push(found);
  }
  const savedPositions = saved.positions.map((name) => canonical.get(fold(name)) ?? name);
  if (sameSet(roles, saved.roles) && sameSet(positions, savedPositions)) return { changed: false };
  await writeSetting(tx, clubId, "auth.strongSignIn", { roles, positions }, personId);
  return { changed: true };
}
