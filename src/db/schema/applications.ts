import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { membershipType } from "./membership.ts";

/** The kinds of extra question a club can ask on an application (docs/specs/applications.md). */
export const APPLICATION_FIELD_KINDS = ["text", "choice", "yes_no", "date"] as const;

/**
 * An extra question a club asks on applications for one membership type. Field definitions are
 * data: change them through src/lib/membership. A retired field stays so old answers keep their question.
 */
export const applicationField = pgTable(
  "application_field",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    label: text("label").notNull(),
    helpText: text("help_text").notNull().default(""),
    kind: text("kind", { enum: APPLICATION_FIELD_KINDS }).notNull(),
    choices: jsonb("choices").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("application_field_club_id_id_unique").on(t.clubId, t.id),
    check("application_field_kind", sql`${t.kind} in ('text', 'choice', 'yes_no', 'date')`),
    check("application_field_choices", sql`jsonb_typeof(${t.choices}) = 'array'`),
    index("application_field_type_idx").on(t.clubId, t.membershipTypeId, t.position),
    foreignKey({
      name: "application_field_type_fk",
      columns: [t.clubId, t.membershipTypeId],
      foreignColumns: [membershipType.clubId, membershipType.id],
    }).onDelete("restrict"),
    clubPolicy(),
  ],
);
