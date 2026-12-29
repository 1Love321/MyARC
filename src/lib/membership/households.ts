// Household rules and households (P1-02, docs/specs/members-and-households.md). Every function
// runs inside the caller's withClub transaction, so a change and its audit entry commit together.
// Queries filter on the club too; row-level security is the second guard (ADR 0002).
import { and, asc, count, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { household, householdMember, householdRule, membershipType, person, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { MAX_NAME_LENGTH, MAX_PRICE_CENTS } from "./types.ts";

export type HouseholdRule = typeof householdRule.$inferSelect;
export type HouseholdRuleInput = { name: string; maxMembers: number; priceCents: number; votes: boolean };
export type Household = { id: string; membershipTypeId: string; members: { personId: string; householdRuleId: string | null; primary: boolean }[] };

/** Input that breaks a rule, or a record that isn't in the club; field and code name the problem. */
export class MembershipError extends Error {
  override name = "MembershipError";
  // Plain fields, not constructor parameter properties, so the worker can run this file as is.
  readonly field: string;
  readonly code: string;
  constructor(field: string, code: string, message: string) {
    super(message);
    this.field = field;
    this.code = code;
  }
}

export const MAX_HOUSEHOLD_RULE_MEMBERS = 20;
const RULE_FIELDS = ["name", "maxMembers", "priceCents", "votes"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function fail(field: string, code: string, message: string): never {
  throw new MembershipError(field, code, message);
}

export async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Membership functions must run inside withClub");
  return clubId;
}

/** The club's offered (not retired) type with this ID, or MembershipError. */
export async function offeredType(tx: ClubTransaction, clubId: string, id: string) {
  const [found] = UUID.test(id)
    ? await tx
        .select()
        .from(membershipType)
        .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, id)))
        .for("share")
    : [];
  if (!found) fail("membershipTypeId", "notFound", "The membership type is not in this club");
  if (found.retiredAt) fail("membershipTypeId", "retired", "The membership type is retired");
  return found;
}

/** As offeredType, and the type must allow household members. */
async function householdType(tx: ClubTransaction, clubId: string, id: string) {
  const type = await offeredType(tx, clubId, id);
  if (!type.householdAllowed) fail("membershipTypeId", "noHouseholds", "The membership type doesn't allow household members");
  return type;
}

export async function assertPerson(tx: ClubTransaction, clubId: string, id: string): Promise<void> {
  const [found] = UUID.test(id)
    ? await tx
        .select({ id: person.id })
        .from(person)
        .where(and(eq(person.clubId, clubId), eq(person.id, id)))
    : [];
  if (!found) fail("personId", "notFound", "The person is not in this club");
}

function validateRule(input: HouseholdRuleInput): HouseholdRuleInput {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) fail("name", "required", "A name is required");
  if (name.length > MAX_NAME_LENGTH) fail("name", "tooLong", `The name is longer than ${MAX_NAME_LENGTH} characters`);
  const { maxMembers, priceCents, votes } = input;
  if (!Number.isInteger(maxMembers) || maxMembers < 1 || maxMembers > MAX_HOUSEHOLD_RULE_MEMBERS) {
    fail("maxMembers", "outOfRange", `A rule allows 1 to ${MAX_HOUSEHOLD_RULE_MEMBERS} members`);
  }
  if (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > MAX_PRICE_CENTS) fail("priceCents", "invalid", "The price must be zero or more whole cents");
  if (typeof votes !== "boolean") fail("votes", "required", "Voting rights must be yes or no");
  return { name, maxMembers, priceCents, votes };
}

async function onRace<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    const constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    if (constraint === "household_rule_type_name_unique") fail("name", "taken", "Another rule of this type has this name");
    // Two writers can pass assertNotInHousehold at once; the unique index catches the second.
    if (constraint === "household_member_one_household") fail("personId", "inHousehold", "The person is already in a household");
    throw error;
  }
}

/** Adds a kind of household member to a type that allows households, and returns its ID. */
export async function createHouseholdRule(tx: ClubTransaction, actor: string, membershipTypeId: string, input: HouseholdRuleInput): Promise<string> {
  const values = validateRule(input);
  const clubId = await currentClub(tx);
  await householdType(tx, clubId, membershipTypeId);
  const [created] = await onRace(
    tx
      .insert(householdRule)
      .values({ ...values, clubId, membershipTypeId })
      .returning({ id: householdRule.id }),
  );
  await recordAudit(tx, { actor, action: "householdRule.create", targetType: "household_rule", targetId: created!.id, after: { membershipTypeId, ...values } });
  return created!.id;
}

/** Changes some of a rule's fields and audits the changed ones. */
export async function updateHouseholdRule(tx: ClubTransaction, actor: string, id: string, changes: { [K in keyof HouseholdRuleInput]?: HouseholdRuleInput[K] | undefined }): Promise<void> {
  const clubId = await currentClub(tx);
  const [current] = UUID.test(id)
    ? await tx
        .select()
        .from(householdRule)
        .where(and(eq(householdRule.clubId, clubId), eq(householdRule.id, id)))
        .for("update")
    : [];
  if (!current) fail("id", "notFound", "The household rule is not in this club");
  await householdType(tx, clubId, current.membershipTypeId);
  const given = Object.fromEntries(Object.entries(changes).filter(([key, value]) => value !== undefined && (RULE_FIELDS as readonly string[]).includes(key)));
  const after = validateRule({ ...current, ...given });
  const changed = RULE_FIELDS.filter((field) => current[field] !== after[field]);
  if (changed.length === 0) return;
  await onRace(
    tx
      .update(householdRule)
      .set({ ...after, updatedAt: sql`now()` })
      .where(and(eq(householdRule.clubId, clubId), eq(householdRule.id, id))),
  );
  await recordAudit(tx, {
    actor,
    action: "householdRule.update",
    targetType: "household_rule",
    targetId: id,
    before: Object.fromEntries(changed.map((field) => [field, current[field]])),
    after: Object.fromEntries(changed.map((field) => [field, after[field]])),
  });
}

/** A type's household rules by name. */
export async function listHouseholdRules(tx: ClubTransaction, membershipTypeId: string): Promise<HouseholdRule[]> {
  if (!UUID.test(membershipTypeId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(householdRule)
    .where(and(eq(householdRule.clubId, clubId), eq(householdRule.membershipTypeId, membershipTypeId)))
    .orderBy(asc(householdRule.name), asc(householdRule.id));
}

async function assertNotInHousehold(tx: ClubTransaction, clubId: string, personId: string): Promise<void> {
  const [already] = await tx
    .select({ id: householdMember.id })
    .from(householdMember)
    .where(and(eq(householdMember.clubId, clubId), eq(householdMember.personId, personId), isNull(householdMember.removedAt)));
  if (already) fail("personId", "inHousehold", "The person is already in a household");
}

/** Creates a household of a type that allows households, with its primary member, and returns its ID. */
export async function createHousehold(tx: ClubTransaction, actor: string, membershipTypeId: string, primaryPersonId: string): Promise<string> {
  const clubId = await currentClub(tx);
  await householdType(tx, clubId, membershipTypeId);
  await assertPerson(tx, clubId, primaryPersonId);
  await assertNotInHousehold(tx, clubId, primaryPersonId);
  const [created] = await tx.insert(household).values({ clubId, membershipTypeId }).returning({ id: household.id });
  await onRace(tx.insert(householdMember).values({ clubId, householdId: created!.id, personId: primaryPersonId }));
  await recordAudit(tx, { actor, action: "household.create", targetType: "household", targetId: created!.id, after: { membershipTypeId, primaryPersonId } });
  return created!.id;
}

// Locks the household so concurrent adds and removes wait for each other.
async function lockHousehold(tx: ClubTransaction, clubId: string, id: string) {
  const [found] = UUID.test(id)
    ? await tx
        .select()
        .from(household)
        .where(and(eq(household.clubId, clubId), eq(household.id, id)))
        .for("update")
    : [];
  if (!found) fail("householdId", "notFound", "The household is not in this club");
  return found;
}

/** Adds a person to a household under one of its type's rules, while the rule has room. */
export async function addHouseholdMember(tx: ClubTransaction, actor: string, householdId: string, personId: string, ruleId: string): Promise<void> {
  const clubId = await currentClub(tx);
  const found = await lockHousehold(tx, clubId, householdId);
  await householdType(tx, clubId, found.membershipTypeId);
  await assertPerson(tx, clubId, personId);
  const [rule] = UUID.test(ruleId)
    ? await tx
        .select()
        .from(householdRule)
        .where(and(eq(householdRule.clubId, clubId), eq(householdRule.id, ruleId), eq(householdRule.membershipTypeId, found.membershipTypeId)))
    : [];
  if (!rule) fail("householdRuleId", "notFound", "The rule is not one of this household's type");
  await assertNotInHousehold(tx, clubId, personId);
  const [used] = await tx
    .select({ n: count() })
    .from(householdMember)
    .where(and(eq(householdMember.clubId, clubId), eq(householdMember.householdId, householdId), eq(householdMember.householdRuleId, ruleId), isNull(householdMember.removedAt)));
  if (used!.n >= rule.maxMembers) fail("householdRuleId", "full", "The household already has the most members this rule allows");
  const [primary] = await tx
    .select({ id: householdMember.id })
    .from(householdMember)
    .where(and(eq(householdMember.clubId, clubId), eq(householdMember.householdId, householdId), isNull(householdMember.householdRuleId), isNull(householdMember.removedAt)));
  if (!primary) fail("householdId", "noPrimary", "The household has no primary member");
  await onRace(tx.insert(householdMember).values({ clubId, householdId, personId, householdRuleId: ruleId }));
  await recordAudit(tx, { actor, action: "household.addMember", targetType: "household", targetId: householdId, after: { personId, householdRuleId: ruleId } });
}

/** Takes a person out of a household; the primary member leaves last. */
export async function removeHouseholdMember(tx: ClubTransaction, actor: string, householdId: string, personId: string): Promise<void> {
  const clubId = await currentClub(tx);
  await lockHousehold(tx, clubId, householdId);
  const current = and(eq(householdMember.clubId, clubId), eq(householdMember.householdId, householdId), isNull(householdMember.removedAt));
  const [member] = UUID.test(personId)
    ? await tx
        .select()
        .from(householdMember)
        .where(and(current, eq(householdMember.personId, personId)))
    : [];
  if (!member) fail("personId", "notFound", "The person is not in this household");
  if (member.householdRuleId === null) {
    const [others] = await tx
      .select({ n: count() })
      .from(householdMember)
      .where(and(current, ne(householdMember.personId, personId), isNotNull(householdMember.householdRuleId)));
    if (others!.n > 0) fail("personId", "primary", "The primary member can't leave while others remain");
  }
  await tx.update(householdMember).set({ removedAt: sql`now()` }).where(and(eq(householdMember.clubId, clubId), eq(householdMember.id, member.id)));
  await recordAudit(tx, { actor, action: "household.removeMember", targetType: "household", targetId: householdId, before: { personId, householdRuleId: member.householdRuleId } });
}

/** A household and its current members, primary first, or null. */
export async function getHousehold(tx: ClubTransaction, id: string): Promise<Household | null> {
  if (!UUID.test(id)) return null;
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(household)
    .where(and(eq(household.clubId, clubId), eq(household.id, id)));
  if (!found) return null;
  const members = await tx
    .select({ personId: householdMember.personId, householdRuleId: householdMember.householdRuleId })
    .from(householdMember)
    .where(and(eq(householdMember.clubId, clubId), eq(householdMember.householdId, id), isNull(householdMember.removedAt)))
    .orderBy(sql`${householdMember.householdRuleId} is not null`, asc(householdMember.createdAt), asc(householdMember.id));
  return { id, membershipTypeId: found.membershipTypeId, members: members.map((m) => ({ ...m, primary: m.householdRuleId === null })) };
}
