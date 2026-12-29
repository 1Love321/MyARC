import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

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

/** A term's place in its life: renewals (#139) move current terms to grace and then lapsed. */
export const TERM_STATUSES = ["pending", "active", "grace", "lapsed", "cancelled"] as const;

/**
 * A kind of household member a membership type allows, such as "Child": how many, what each
 * costs for a full term and whether each votes (docs/specs/members-and-households.md).
 */
export const householdRule = pgTable(
  "household_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    name: text("name").notNull(),
    maxMembers: integer("max_members").notNull(),
    priceCents: integer("price_cents").notNull(),
    votes: boolean("votes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("household_rule_type_name_unique").on(t.clubId, t.membershipTypeId, t.name),
    unique("household_rule_club_id_id_unique").on(t.clubId, t.id),
    unique("household_rule_club_type_id_unique").on(t.clubId, t.membershipTypeId, t.id),
    check("household_rule_max_members", sql`${t.maxMembers} between 1 and 20`),
    check("household_rule_price", sql`${t.priceCents} >= 0`),
    foreignKey({ name: "household_rule_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    clubPolicy(),
  ],
);

/** People sharing one membership of one type (glossary: Household). */
export const household = pgTable(
  "household",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("household_club_id_id_unique").on(t.clubId, t.id),
    foreignKey({ name: "household_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    clubPolicy(),
  ],
);

/**
 * A person in a household. The primary member has no rule; the others have the rule they are
 * covered under. Leaving sets removed_at, and a person is in at most one household at a time.
 */
export const householdMember = pgTable(
  "household_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    householdId: uuid("household_id").notNull(),
    personId: uuid("person_id").notNull(),
    householdRuleId: uuid("household_rule_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("household_member_one_household").on(t.clubId, t.personId).where(sql`${t.removedAt} is null`),
    uniqueIndex("household_member_one_primary")
      .on(t.householdId)
      .where(sql`${t.removedAt} is null and ${t.householdRuleId} is null`),
    index("household_member_household_id_idx").on(t.householdId),
    foreignKey({ name: "household_member_household_fk", columns: [t.clubId, t.householdId], foreignColumns: [household.clubId, household.id] }),
    foreignKey({ name: "household_member_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "household_member_rule_fk", columns: [t.clubId, t.householdRuleId], foreignColumns: [householdRule.clubId, householdRule.id] }),
    clubPolicy(),
  ],
);

/**
 * One term of one person on one membership type (glossary: Term). end_date is the expiry date,
 * the last day covered; null never expires. price_cents is what the term was charged.
 */
export const membershipTerm = pgTable(
  "membership_term",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    membershipTypeId: uuid("membership_type_id").notNull(),
    householdRuleId: uuid("household_rule_id"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    status: text("status", { enum: TERM_STATUSES }).notNull(),
    priceCents: integer("price_cents").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("membership_term_status", sql`${t.status} in ('pending', 'active', 'grace', 'lapsed', 'cancelled')`),
    check("membership_term_price", sql`${t.priceCents} >= 0`),
    check("membership_term_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
    index("membership_term_person_id_idx").on(t.personId),
    index("membership_term_status_idx").on(t.clubId, t.status),
    foreignKey({ name: "membership_term_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "membership_term_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    // A term's rule must be one of the term's own type.
    foreignKey({
      name: "membership_term_rule_fk",
      columns: [t.clubId, t.membershipTypeId, t.householdRuleId],
      foreignColumns: [householdRule.clubId, householdRule.membershipTypeId, householdRule.id],
    }),
    clubPolicy(),
  ],
);
