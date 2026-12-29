import { sql } from "drizzle-orm";
import { boolean, foreignKey, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

/**
 * What a member hides from other members on the roster (P1-18, docs/specs/roster.md); at most one
 * row per person, and no row hides nothing. The board still sees hidden fields.
 */
export const rosterPreference = pgTable(
  "roster_preference",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    hideEmail: boolean("hide_email").notNull().default(false),
    hidePhone: boolean("hide_phone").notNull().default(false),
    hideAddress: boolean("hide_address").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("roster_preference_club_person_unique").on(t.clubId, t.personId),
    foreignKey({ name: "roster_preference_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);
