import { sql } from "drizzle-orm";
import { getDb, type Db } from "./client.ts";
import { APP_ROLE } from "./rls.ts";

export type ClubTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let switchRole: Promise<boolean> | undefined;

// True when the connection role would bypass row-level security, so each transaction
// must switch to APP_ROLE. Throws if that role is missing rather than run unguarded.
async function mustSwitchRole(): Promise<boolean> {
  const { rows } = await getDb().execute<{ bypass: boolean; has_app_role: boolean }>(sql`
    select r.rolsuper or r.rolbypassrls as bypass,
      exists (select 1 from pg_roles where rolname = ${APP_ROLE}) as has_app_role
    from pg_roles r where r.rolname = current_user`);
  const row = rows[0];
  if (!row) throw new Error("Could not read the database role");
  return decideRoleSwitch(row.bypass, row.has_app_role);
}

/** Exported for tests only; index.ts does not re-export it. */
export function decideRoleSwitch(bypassesRls: boolean, hasAppRole: boolean): boolean {
  if (bypassesRls && !hasAppRole) {
    throw new Error(`The database role bypasses row-level security and the ${APP_ROLE} role is missing; run pnpm db:migrate`);
  }
  return bypassesRls;
}

/**
 * Runs fn in one transaction scoped to a club: row-level security lets it see and change
 * only that club's rows. This is the only way the app reaches the database.
 */
export async function withClub<T>(clubId: string, fn: (tx: ClubTransaction) => Promise<T>): Promise<T> {
  if (!UUID.test(clubId)) throw new TypeError("withClub needs a club ID that is a UUID");
  switchRole ??= mustSwitchRole().catch((error: unknown) => {
    switchRole = undefined;
    throw error;
  });
  const asAppRole = await switchRole;
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.club_id', ${clubId}, true)`);
    if (asAppRole) await tx.execute(sql.raw(`set local role ${APP_ROLE}`));
    return fn(tx);
  });
}
