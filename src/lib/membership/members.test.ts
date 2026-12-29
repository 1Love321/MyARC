import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  addHouseholdMember,
  createHousehold,
  createHouseholdRule,
  createMembershipTerm,
  createMembershipType,
  listMembershipTerms,
  MembershipError,
  removeHouseholdMember,
  retireMembershipType,
  rosterCounts,
  setMembershipTermStatus,
  voterList,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const clubC = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);

const family: MembershipTypeInput = {
  name: "Family",
  priceCents: 2400,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "monthly",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: true,
};
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const addPerson = (name: string) =>
  inA(async (tx) => (await tx.insert(person).values({ clubId: clubA, name }).returning({ id: person.id }))[0]!.id);

let familyId = "";
let spouseRuleId = "";
const people = { primary: "", spouse: "", child: "" };

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB, clubC]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  familyId = await inA((tx) => createMembershipType(tx, actor, family));
  const spouseRule = (spouseRuleId = await inA((tx) => createHouseholdRule(tx, actor, familyId, { name: "Spouse", maxMembers: 1, priceCents: 1200, votes: true })));
  const childRule = await inA((tx) => createHouseholdRule(tx, actor, familyId, { name: "Child", maxMembers: 3, priceCents: 0, votes: false }));
  people.primary = await addPerson("N0CALL");
  people.spouse = await addPerson("N0SPS");
  people.child = await addPerson("N0KID");
  const householdId = await inA((tx) => createHousehold(tx, actor, familyId, people.primary));
  await inA((tx) => addHouseholdMember(tx, actor, householdId, people.spouse, spouseRule));
  await inA((tx) => addHouseholdMember(tx, actor, householdId, people.child, childRule));
});

describe("membership terms", () => {
  it("works out dates and price, using the household rule's price for household members", async () => {
    const primaryTerm = await inA((tx) => createMembershipTerm(tx, actor, { personId: people.primary, membershipTypeId: familyId, joinDate: "2027-10-15" }));
    await inA((tx) => createMembershipTerm(tx, actor, { personId: people.spouse, membershipTypeId: familyId, joinDate: "2027-10-15", status: "active" }));
    const [primary] = await inA((tx) => listMembershipTerms(tx, people.primary));
    const [spouse] = await inA((tx) => listMembershipTerms(tx, people.spouse));
    expect(primary).toMatchObject({ id: primaryTerm, startDate: "2027-01-01", endDate: "2027-12-31", status: "pending", priceCents: 600, householdRuleId: null });
    expect(spouse).toMatchObject({ startDate: "2027-01-01", endDate: "2027-12-31", status: "active", priceCents: 300 });
    expect(spouse!.householdRuleId).toBe(spouseRuleId);
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, primaryTerm)))
        .orderBy(asc(auditEntry.seq)),
    );
    expect(audit.map((e) => e.action)).toEqual(["membershipTerm.create"]);
    expect(audit[0]!.after).toMatchObject({ personId: people.primary, priceCents: 600, status: "pending" });
  });

  it("charges the type's price to someone not in a household of the type, and lists terms newest first", async () => {
    const who = await addPerson("N0SGL");
    const older = await inA((tx) => createMembershipTerm(tx, actor, { personId: who, membershipTypeId: familyId, joinDate: "2026-01-05" }));
    const newer = await inA((tx) => createMembershipTerm(tx, actor, { personId: who, membershipTypeId: familyId, joinDate: "2027-01-05" }));
    const terms = await inA((tx) => listMembershipTerms(tx, who));
    expect(terms.map((t) => [t.id, t.startDate, t.priceCents, t.householdRuleId])).toEqual([
      [newer, "2027-01-01", 2400, null],
      [older, "2026-01-01", 2400, null],
    ]);
    await inA((tx) => setMembershipTermStatus(tx, actor, older, "cancelled"));
    expect(await fieldError(inA((tx) => setMembershipTermStatus(tx, actor, older, "active")))).toBe("status:notAllowed");
    const retired = await inA((tx) => createMembershipType(tx, actor, { ...family, name: "Old family" }));
    await inA((tx) => retireMembershipType(tx, actor, retired));
    expect(await fieldError(inA((tx) => createMembershipTerm(tx, actor, { personId: who, membershipTypeId: retired, joinDate: "2027-01-01" })))).toBe(
      "membershipTypeId:retired",
    );
  });

  it("moves a term between statuses only along the allowed paths", async () => {
    const who = await addPerson("N0STS");
    const id = await inA((tx) => createMembershipTerm(tx, actor, { personId: who, membershipTypeId: familyId, joinDate: "2027-01-01" }));
    expect(await fieldError(inA((tx) => setMembershipTermStatus(tx, actor, id, "grace")))).toBe("status:notAllowed");
    for (const status of ["active", "grace", "active", "lapsed"] as const) await inA((tx) => setMembershipTermStatus(tx, actor, id, status));
    expect(await fieldError(inA((tx) => setMembershipTermStatus(tx, actor, id, "active")))).toBe("status:notAllowed");
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id), eq(auditEntry.action, "membershipTerm.status")))
        .orderBy(asc(auditEntry.seq)),
    );
    expect(audit.map((e) => [e.before, e.after])).toEqual([
      [{ status: "pending" }, { status: "active" }],
      [{ status: "active" }, { status: "grace" }],
      [{ status: "grace" }, { status: "active" }],
      [{ status: "active" }, { status: "lapsed" }],
    ]);
  });

  it("refuses a bad join date, a bad status and unknown people or types", async () => {
    const term = { personId: people.child, membershipTypeId: familyId, joinDate: "2027-01-01" };
    expect(await fieldError(inA((tx) => createMembershipTerm(tx, actor, { ...term, joinDate: "2027-02-30" })))).toBe("joinDate:invalid");
    expect(await fieldError(inA((tx) => createMembershipTerm(tx, actor, { ...term, status: "lapsed" as "active" })))).toBe("status:unknown");
    expect(await fieldError(inA((tx) => createMembershipTerm(tx, actor, { ...term, personId: randomUUID() })))).toBe("personId:notFound");
    expect(await fieldError(inA((tx) => createMembershipTerm(tx, actor, { ...term, membershipTypeId: randomUUID() })))).toBe("membershipTypeId:notFound");
    expect(await fieldError(inA((tx) => setMembershipTermStatus(tx, actor, randomUUID(), "active")))).toBe("id:notFound");
  });
});

describe("roster counts and the voter list", () => {
  it("counts a household of two voting and one non-voting member", async () => {
    const inC = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubC, fn);
    const add = (name: string) => inC(async (tx) => (await tx.insert(person).values({ clubId: clubC, name }).returning({ id: person.id }))[0]!.id);
    const typeId = await inC((tx) => createMembershipType(tx, actor, family));
    const spouseRule = await inC((tx) => createHouseholdRule(tx, actor, typeId, { name: "Spouse", maxMembers: 1, priceCents: 1200, votes: true }));
    const childRule = await inC((tx) => createHouseholdRule(tx, actor, typeId, { name: "Child", maxMembers: 3, priceCents: 0, votes: false }));
    const [primary, spouse, child, lapsed, removed] = [await add("N0CALL"), await add("N0SPS"), await add("N0KID"), await add("N0LAP"), await add("N0REM")];
    const householdId = await inC((tx) => createHousehold(tx, actor, typeId, primary));
    for (const [who, rule] of [[spouse, spouseRule], [child, childRule], [removed, childRule]] as const) {
      await inC((tx) => addHouseholdMember(tx, actor, householdId, who, rule));
    }
    await inC((tx) => removeHouseholdMember(tx, actor, householdId, removed));
    const term = (personId: string) => inC((tx) => createMembershipTerm(tx, actor, { personId, membershipTypeId: typeId, joinDate: "2027-03-01", status: "active" }));
    await term(primary);
    await term(spouse);
    await inC(async (tx) => setMembershipTermStatus(tx, actor, await term(child), "grace"));
    await inC(async (tx) => setMembershipTermStatus(tx, actor, await term(lapsed), "lapsed"));
    // Removed from the household before the term: charged the type's price, no rule, and votes by the type.
    await term(removed);
    const [own] = await inC((tx) => listMembershipTerms(tx, removed));
    expect(own).toMatchObject({ householdRuleId: null, priceCents: 2000 });
    await inC((tx) => setMembershipTermStatus(tx, actor, own!.id, "cancelled"));
    expect(await inC((tx) => rosterCounts(tx))).toEqual({ members: 3, voting: 2, nonVoting: 1, households: 1 });
    expect(await inC((tx) => voterList(tx))).toEqual([
      { personId: primary, name: "N0CALL" },
      { personId: spouse, name: "N0SPS" },
    ]);
  });
});

describe("cross-club isolation", () => {
  it("doesn't list, count or change another club's terms", async () => {
    const [primaryTerm] = await inA((tx) => listMembershipTerms(tx, people.primary));
    expect(await inB((tx) => listMembershipTerms(tx, people.primary))).toEqual([]);
    expect(await inB((tx) => rosterCounts(tx))).toEqual({ members: 0, voting: 0, nonVoting: 0, households: 0 });
    expect(await inB((tx) => voterList(tx))).toEqual([]);
    expect(await fieldError(inB((tx) => setMembershipTermStatus(tx, actor, primaryTerm!.id, "cancelled")))).toBe("id:notFound");
    expect(await fieldError(inB((tx) => createMembershipTerm(tx, actor, { personId: people.primary, membershipTypeId: familyId, joinDate: "2027-01-01" })))).toBe(
      "membershipTypeId:notFound",
    );
    const typeB = await inB((tx) => createMembershipType(tx, actor, family));
    expect(await fieldError(inB((tx) => createMembershipTerm(tx, actor, { personId: people.primary, membershipTypeId: typeB, joinDate: "2027-01-01" })))).toBe(
      "personId:notFound",
    );
  });
});
