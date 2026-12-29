import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, householdMember, membershipTerm, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  addHouseholdMember,
  createHousehold,
  createHouseholdRule,
  createMembershipType,
  getHousehold,
  listHouseholdRules,
  MembershipError,
  removeHouseholdMember,
  retireMembershipType,
  updateHouseholdRule,
  updateMembershipType,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);

const family: MembershipTypeInput = {
  name: "Family",
  priceCents: 3000,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: true,
};
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const dbError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: { cause?: { constraint?: string } }) => error.cause?.constraint,
  );
const addPerson = (name: string) =>
  inA(async (tx) => (await tx.insert(person).values({ clubId: clubA, name }).returning({ id: person.id }))[0]!.id);

let familyId = "";
let individualId = "";
let spouseRule = "";
let childRule = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  familyId = await inA((tx) => createMembershipType(tx, actor, family));
  individualId = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Individual", householdAllowed: false }));
  spouseRule = await inA((tx) => createHouseholdRule(tx, actor, familyId, { name: " Spouse or partner ", maxMembers: 1, priceCents: 1000, votes: true }));
  childRule = await inA((tx) => createHouseholdRule(tx, actor, familyId, { name: "Child", maxMembers: 3, priceCents: 0, votes: false }));
});

describe("household rules", () => {
  it("lists a type's rules by name, trimmed, and audits the change", async () => {
    const rules = await inA((tx) => listHouseholdRules(tx, familyId));
    expect(rules.map((r) => [r.name, r.maxMembers, r.priceCents, r.votes])).toEqual([
      ["Child", 3, 0, false],
      ["Spouse or partner", 1, 1000, true],
    ]);
    await inA((tx) => updateHouseholdRule(tx, actor, childRule, { maxMembers: 4, name: undefined }));
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, childRule)))
        .orderBy(asc(auditEntry.seq)),
    );
    expect(audit.map((e) => [e.action, e.before, e.after])).toEqual([
      ["householdRule.create", null, { membershipTypeId: familyId, name: "Child", maxMembers: 3, priceCents: 0, votes: false }],
      ["householdRule.update", { maxMembers: 3 }, { maxMembers: 4 }],
    ]);
  });

  it("refuses bad input, a taken name and a type without households", async () => {
    const rule = { name: "Grandparent", maxMembers: 1, priceCents: 0, votes: false };
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, familyId, { ...rule, name: " " })))).toBe("name:required");
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, familyId, { ...rule, maxMembers: 21 })))).toBe("maxMembers:outOfRange");
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, familyId, { ...rule, priceCents: -1 })))).toBe("priceCents:invalid");
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, familyId, { ...rule, name: "Child" })))).toBe("name:taken");
    expect(await fieldError(inA((tx) => updateHouseholdRule(tx, actor, spouseRule, { name: "Child" })))).toBe("name:taken");
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, individualId, rule)))).toBe("membershipTypeId:noHouseholds");
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, "nope", rule)))).toBe("membershipTypeId:notFound");
  });

  it("refuses rules once a type is retired or stops allowing households", async () => {
    const noLonger = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Couple" }));
    const coupleRule = await inA((tx) => createHouseholdRule(tx, actor, noLonger, { name: "Partner", maxMembers: 1, priceCents: 0, votes: true }));
    await inA((tx) => updateMembershipType(tx, actor, noLonger, { householdAllowed: false }));
    expect(await fieldError(inA((tx) => updateHouseholdRule(tx, actor, coupleRule, { votes: false })))).toBe("membershipTypeId:noHouseholds");
    expect(await fieldError(inA((tx) => updateHouseholdRule(tx, actor, randomUUID(), { votes: false })))).toBe("id:notFound");
  });

  it("refuses rules on a retired type", async () => {
    const retired = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Old family" }));
    const rule = await inA((tx) => createHouseholdRule(tx, actor, retired, { name: "Child", maxMembers: 1, priceCents: 0, votes: false }));
    await inA((tx) => retireMembershipType(tx, actor, retired));
    expect(await fieldError(inA((tx) => createHouseholdRule(tx, actor, retired, { name: "Other", maxMembers: 1, priceCents: 0, votes: false })))).toBe(
      "membershipTypeId:retired",
    );
    expect(await fieldError(inA((tx) => updateHouseholdRule(tx, actor, rule, { votes: true })))).toBe("membershipTypeId:retired");
  });
});

describe("households", () => {
  it("adds members under rules while they have room, and removes the primary last", async () => {
    const [primary, spouse, other, child] = [await addPerson("N0CALL"), await addPerson("N0SPS"), await addPerson("N0OTH"), await addPerson("N0KID")];
    const id = await inA((tx) => createHousehold(tx, actor, familyId, primary));
    await inA((tx) => addHouseholdMember(tx, actor, id, spouse, spouseRule));
    expect(await fieldError(inA((tx) => addHouseholdMember(tx, actor, id, other, spouseRule)))).toBe("householdRuleId:full");
    expect(await fieldError(inA((tx) => addHouseholdMember(tx, actor, id, spouse, childRule)))).toBe("personId:inHousehold");
    await inA((tx) => addHouseholdMember(tx, actor, id, child, childRule));
    expect(await inA((tx) => getHousehold(tx, id))).toEqual({
      id,
      membershipTypeId: familyId,
      members: [
        { personId: primary, householdRuleId: null, primary: true },
        { personId: spouse, householdRuleId: spouseRule, primary: false },
        { personId: child, householdRuleId: childRule, primary: false },
      ],
    });
    expect(await fieldError(inA((tx) => removeHouseholdMember(tx, actor, id, primary)))).toBe("personId:primary");
    await inA((tx) => removeHouseholdMember(tx, actor, id, spouse));
    await inA((tx) => addHouseholdMember(tx, actor, id, other, spouseRule));
    expect((await inA((tx) => getHousehold(tx, id)))!.members.map((m) => m.personId)).toEqual([primary, child, other]);
    const left = await inA((tx) => tx.select().from(householdMember).where(and(eq(householdMember.clubId, clubA), eq(householdMember.personId, spouse))));
    expect(left).toHaveLength(1);
    expect(left[0]!.removedAt).toBeInstanceOf(Date);
    expect(await inA((tx) => getHousehold(tx, randomUUID()))).toBeNull();
    const audit = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id))));
    expect(audit.map((e) => e.action).sort()).toEqual(["household.addMember", "household.addMember", "household.addMember", "household.create", "household.removeMember"]);
  });

  it("refuses a rule of another type and a type without households", async () => {
    const [primary, child] = [await addPerson("N0ONE"), await addPerson("N0TWO")];
    expect(await fieldError(inA((tx) => createHousehold(tx, actor, individualId, primary)))).toBe("membershipTypeId:noHouseholds");
    const otherType = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Student family" }));
    const otherRule = await inA((tx) => createHouseholdRule(tx, actor, otherType, { name: "Child", maxMembers: 1, priceCents: 0, votes: false }));
    const id = await inA((tx) => createHousehold(tx, actor, familyId, primary));
    expect(await fieldError(inA((tx) => addHouseholdMember(tx, actor, id, child, otherRule)))).toBe("householdRuleId:notFound");
    const elsewhere = await addPerson("N0ELS");
    const second = await inA((tx) => createHousehold(tx, actor, familyId, elsewhere));
    expect(await fieldError(inA((tx) => addHouseholdMember(tx, actor, second, primary, childRule)))).toBe("personId:inHousehold");
    expect(await fieldError(inA((tx) => createHousehold(tx, actor, familyId, primary)))).toBe("personId:inHousehold");
  });

  it("lets the primary member leave when alone, and then refuses new members", async () => {
    const [primary, child] = [await addPerson("N0SOL"), await addPerson("N0LAT")];
    const id = await inA((tx) => createHousehold(tx, actor, familyId, primary));
    await inA((tx) => removeHouseholdMember(tx, actor, id, primary));
    expect((await inA((tx) => getHousehold(tx, id)))!.members).toEqual([]);
    expect(await fieldError(inA((tx) => addHouseholdMember(tx, actor, id, child, childRule)))).toBe("householdId:noPrimary");
  });

  it("the database keeps a person in one household at a time, with one primary member", async () => {
    const [first, second, third] = [await addPerson("N0AAA"), await addPerson("N0BBB"), await addPerson("N0CCC")];
    const one = await inA((tx) => createHousehold(tx, actor, familyId, first));
    const two = await inA((tx) => createHousehold(tx, actor, familyId, second));
    const insert = (householdId: string, personId: string, householdRuleId: string | null) =>
      inA((tx) => tx.insert(householdMember).values({ clubId: clubA, householdId, personId, householdRuleId }));
    expect(await dbError(insert(two, first, childRule))).toBe("household_member_one_household");
    expect(await dbError(insert(one, third, null))).toBe("household_member_one_primary");
  });

  it("rejects terms with an unknown status, a negative price or an end before the start", async () => {
    const who = await addPerson("N0TRM");
    const otherType = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Club family" }));
    const otherTypeRule = await inA((tx) => createHouseholdRule(tx, actor, otherType, { name: "Child", maxMembers: 1, priceCents: 0, votes: false }));
    const term = { clubId: clubA, personId: who, membershipTypeId: familyId, startDate: "2027-01-01", endDate: "2027-12-31", status: "active" as const, priceCents: 0 };
    const insert = (changes: object) => inA((tx) => tx.insert(membershipTerm).values({ ...term, ...changes }));
    expect(await dbError(insert({ status: "paused" }))).toBe("membership_term_status");
    expect(await dbError(insert({ priceCents: -1 }))).toBe("membership_term_price");
    expect(await dbError(insert({ endDate: "2026-12-31" }))).toBe("membership_term_dates");
    expect(await dbError(insert({ householdRuleId: otherTypeRule }))).toBe("membership_term_rule_fk");
    expect(await dbError(insert({ householdRuleId: childRule }))).toBe("no error");
  });
});

describe("cross-club isolation", () => {
  it("doesn't list, return or change another club's rules and households", async () => {
    const primary = await addPerson("N0XYZ");
    const id = await inA((tx) => createHousehold(tx, actor, familyId, primary));
    expect(await inB((tx) => listHouseholdRules(tx, familyId))).toEqual([]);
    expect(await inB((tx) => getHousehold(tx, id))).toBeNull();
    expect(await fieldError(inB((tx) => updateHouseholdRule(tx, actor, spouseRule, { votes: false })))).toBe("id:notFound");
    expect(await fieldError(inB((tx) => createHouseholdRule(tx, actor, familyId, { name: "X", maxMembers: 1, priceCents: 0, votes: false })))).toBe(
      "membershipTypeId:notFound",
    );
    expect(await fieldError(inB((tx) => removeHouseholdMember(tx, actor, id, primary)))).toBe("householdId:notFound");
    const typeB = await inB((tx) => createMembershipType(tx, actor, family));
    const personB = await inB(async (tx) => (await tx.insert(person).values({ clubId: clubB, name: "N0BEE" }).returning({ id: person.id }))[0]!.id);
    const householdB = await inB((tx) => createHousehold(tx, actor, typeB, personB));
    expect(await fieldError(inB((tx) => addHouseholdMember(tx, actor, householdB, primary, spouseRule)))).toBe("personId:notFound");
    const otherB = await inB(async (tx) => (await tx.insert(person).values({ clubId: clubB, name: "N0BEB" }).returning({ id: person.id }))[0]!.id);
    expect(await fieldError(inB((tx) => addHouseholdMember(tx, actor, householdB, otherB, spouseRule)))).toBe("householdRuleId:notFound");
    const ruleB = await inB((tx) => createHouseholdRule(tx, actor, typeB, { name: "Child", maxMembers: 2, priceCents: 0, votes: false }));
    // The composite foreign keys reject rows that point into another club.
    expect(await dbError(inB((tx) => tx.insert(householdMember).values({ clubId: clubB, householdId: householdB, personId: primary, householdRuleId: ruleB })))).toBe(
      "household_member_person_fk",
    );
    const term = { clubId: clubB, personId: personB, membershipTypeId: typeB, startDate: "2027-01-01", status: "active" as const, priceCents: 0 };
    expect(await dbError(inB((tx) => tx.insert(membershipTerm).values({ ...term, membershipTypeId: familyId })))).toBe("membership_term_type_fk");
    expect(await dbError(inB((tx) => tx.insert(membershipTerm).values({ ...term, personId: primary })))).toBe("membership_term_person_fk");
  });
});
