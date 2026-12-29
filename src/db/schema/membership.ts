import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";

/** How a membership type's terms line up with the calendar (docs/specs/membership-types.md). */
export const RENEWAL_MODELS = ["calendar_year", "fiscal_year", "anniversary"] as const;
/** How the price of a term joined part-way through a year is worked out. */
export const PRORATION_RULES = ["none", "monthly"] as const;

/**
 * A kind of membership the club offers (glossary: Membership type). Read and change types
 * through src/lib/membership; a retired type stays so past terms keep pointing at it.
 */
export const membershipType = pgTable(
  "membership_type",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    name: text("name").notNull(),
    priceCents: integer("price_cents").notNull(),
    // Null: the term never expires (life or honorary membership).
    termMonths: integer("term_months"),
    renewalModel: text("renewal_model", { enum: RENEWAL_MODELS }).notNull(),
    proration: text("proration", { enum: PRORATION_RULES }).notNull().default("none"),
    votes: boolean("votes").notNull(),
    eligibilityNotes: text("eligibility_notes").notNull().default(""),
    householdAllowed: boolean("household_allowed").notNull().default(false),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // (club_id, id) is unique so terms and applications can point at a type in their own club only.
  (t) => [
    unique("membership_type_club_id_name_unique").on(t.clubId, t.name),
    unique("membership_type_club_id_id_unique").on(t.clubId, t.id),
    check("membership_type_price", sql`${t.priceCents} >= 0`),
    check("membership_type_term_months", sql`${t.termMonths} is null or ${t.termMonths} between 1 and 120`),
    check("membership_type_renewal_model", sql`${t.renewalModel} in ('calendar_year', 'fiscal_year', 'anniversary')`),
    check("membership_type_proration", sql`${t.proration} in ('none', 'monthly')`),
    check(
      "membership_type_whole_years",
      sql`${t.renewalModel} = 'anniversary' or ${t.termMonths} is null or ${t.termMonths} % 12 = 0`,
    ),
    check("membership_type_anniversary_not_prorated", sql`${t.renewalModel} <> 'anniversary' or ${t.proration} = 'none'`),
    clubPolicy(),
  ],
);
