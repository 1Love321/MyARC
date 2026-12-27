// Operator commands only (such as pnpm audit:verify): reads across clubs with the connection
// role. Not exported from @/db; app code always goes through withClub.
import { sql } from "drizzle-orm";
import { getDb } from "./client.ts";

export { closeDb } from "./client.ts";

/**
 * Every club's ID. Works only when the connection role bypasses row-level security;
 * otherwise it throws, rather than return the empty list row-level security would give.
 */
export async function listClubIds(): Promise<string[]> {
  const db = getDb();
  const { rows } = await db.execute<{ bypass: boolean }>(
    sql`select rolsuper or rolbypassrls as bypass from pg_roles where rolname = current_user`,
  );
  if (!rows[0]?.bypass) {
    throw new Error("The database role cannot see every club; pass club IDs instead");
  }
  const clubs = await db.execute<{ id: string }>(sql`select id from club order by id`);
  return clubs.rows.map((r) => r.id);
}
