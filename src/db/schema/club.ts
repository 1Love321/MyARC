import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { clubPolicy } from "../rls.ts";

/** One organization using the app. Every other table belongs to a club through club_id. */
export const club = pgTable(
  "club",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [clubPolicy("id")],
);

/** The club_id column every other table must have: `clubId: clubIdColumn()`. */
export function clubIdColumn() {
  return uuid("club_id")
    .notNull()
    .references(() => club.id);
}
