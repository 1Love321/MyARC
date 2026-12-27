// The installer's view of the database (P0-03): whether the install has its club yet, and
// creating that one club. Both read across clubs, so they need a login that sees every club.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./client.ts";
import { APP_ROLE } from "./rls.ts";
import { club } from "./schema/club.ts";
import type { ClubTransaction } from "./with-club.ts";

/** The install already has its club, so the installer is locked. */
export class AlreadyInstalledError extends Error {
  override name = "AlreadyInstalledError";
}

/** The database login is held to row-level security, so it can't tell whether a club exists. */
export class InstallRoleError extends Error {
  override name = "InstallRoleError";
}

async function assertSeesEveryClub(tx: ClubTransaction): Promise<void> {
  const { rows } = await tx.execute<{ bypass: boolean; has_app_role: boolean }>(sql`
    select r.rolsuper or r.rolbypassrls as bypass,
      exists (select 1 from pg_roles where rolname = ${APP_ROLE}) as has_app_role
    from pg_roles r where r.rolname = current_user`);
  if (!rows[0]?.bypass) {
    throw new InstallRoleError("The database login is held to row-level security, so the installer can't tell whether a club exists");
  }
  if (!rows[0].has_app_role) throw new InstallRoleError(`The ${APP_ROLE} role is missing; run pnpm db:migrate`);
}

/** The install's club, or null before the installer has run. */
export function installedClubId(): Promise<string | null> {
  return getDb().transaction(async (tx) => {
    await assertSeesEveryClub(tx);
    const { rows } = await tx.execute<{ id: string }>(sql`select id from club order by created_at, id limit 1`);
    return rows[0]?.id ?? null;
  });
}

/**
 * Creates the install's one club and runs fn in the same transaction, scoped to it as withClub
 * is. Throws AlreadyInstalledError if a club exists; an advisory lock serializes installers.
 */
export function withNewClub<T>(name: string, fn: (tx: ClubTransaction, clubId: string) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:install'))`);
    await assertSeesEveryClub(tx);
    const { rows } = await tx.execute<{ found: boolean }>(sql`select exists (select 1 from club) as found`);
    if (rows[0]?.found) throw new AlreadyInstalledError("The install already has its club");
    const clubId = randomUUID();
    await tx.execute(sql`select set_config('app.club_id', ${clubId}, true)`);
    await tx.execute(sql.raw(`set local role ${APP_ROLE}`));
    await tx.insert(club).values({ id: clubId, name });
    return fn(tx, clubId);
  });
}
