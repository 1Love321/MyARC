import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

/**
 * An office such as President or Treasurer (glossary: Position). Roles granted to a position
 * reach whoever holds it today. Read and change positions through src/lib/positions.
 */
export const position = pgTable(
  "position",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // (club_id, id) is unique so terms and grants can point at a position in their own club only.
  (t) => [unique("position_club_id_name_unique").on(t.clubId, t.name), unique("position_club_id_id_unique").on(t.clubId, t.id), clubPolicy()],
);

/**
 * One person's time in a position, from start_date up to (not including) end_date; an open
 * term has no end date. Terms are history: a trigger rejects deleting or rewriting them.
 */
export const positionTerm = pgTable(
  "position_term",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    positionId: uuid("position_id").notNull(),
    personId: uuid("person_id").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("position_term_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
    uniqueIndex("position_term_one_open").on(t.positionId).where(sql`${t.endDate} is null`),
    index("position_term_person_id_idx").on(t.personId),
    // Composite keys: a term can only point at a position or person in its own club. Restrict, so history stays.
    foreignKey({ name: "position_term_position_fk", columns: [t.clubId, t.positionId], foreignColumns: [position.clubId, position.id] }).onDelete(
      "restrict",
    ),
    foreignKey({ name: "position_term_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);
