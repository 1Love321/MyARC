import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy } from "../rls.ts";
import { user } from "./auth.ts";
import { clubIdColumn } from "./club.ts";

/**
 * Anyone the club knows about (glossary: Person). Most people never sign in, so user_id
 * is null until createUserForPerson in src/lib/auth gives them a sign-in identity.
 */
export const person = pgTable(
  "person",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn(),
    name: text("name").notNull(),
    email: text("email"),
    // Free text the roster shows (P1-17, docs/specs/roster.md); address may span lines.
    phone: text("phone"),
    address: text("address"),
    userId: uuid("user_id")
      .unique()
      .references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // (club_id, id) is unique so other tables can point at a person in their own club only.
  (t) => [
    unique("person_club_id_id_unique").on(t.clubId, t.id),
    check("person_phone_length", sql`char_length(${t.phone}) <= 40`),
    check("person_address_length", sql`char_length(${t.address}) <= 500`),
    clubPolicy(),
  ],
);
