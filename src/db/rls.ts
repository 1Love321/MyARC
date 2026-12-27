import { sql } from "drizzle-orm";
import { pgPolicy } from "drizzle-orm/pg-core";

/** The role withClub switches to when the connection role would bypass row-level security. */
export const APP_ROLE = "myarc_app";

/** The current club, as set by withClub. Null (so no row matches) when it is not set. */
export const CURRENT_CLUB_ID = "nullif(current_setting('app.club_id', true), '')::uuid";

/**
 * A policy that lets a row be read or written only by its own club.
 * Add it to every table: `pgTable("name", { ... }, () => [clubPolicy()])`.
 * Drizzle enables row-level security on a table with a policy; `pnpm db:migrate` forces it.
 */
export function clubPolicy(column = "club_id") {
  const sameClub = sql`${sql.identifier(column)} = ${sql.raw(CURRENT_CLUB_ID)}`;
  return pgPolicy("club_isolation", { as: "permissive", for: "all", using: sameClub, withCheck: sameClub });
}
