import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  auditEntry,
  club,
  household,
  householdMember,
  householdRule,
  memberImport,
  memberRecord,
  membershipTerm,
  person,
  withClub,
  type ClubTransaction,
} from "@/db";
import { migrate } from "@/db/migrate";
import {
  createHouseholdRule,
  createMemberImport,
  createMembershipType,
  MembershipError,
  retireMembershipType,
  setImportMapping,
  type MembershipTypeInput,
} from ".";
import { listJobs } from "@/lib/jobs";
import { MEMBER_IMPORT_JOB, memberImportJob, planImport, runImport, startImport } from "./import-run.ts";
import { termFor } from "./rules.ts";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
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
const HEADER = "Name,Email,Call,Class,Type,Start,End,Status,Family,Role";
const GOOD = [
  HEADER,
  "Pat Example,pat@example.org,n0call,Extra,family,2030-01-01,12/31/2030,,F1,Primary",
  "Sam Example,sam@example.org,,,Family,2030-01-01,2030-12-31,,F1,spouse or partner",
  "Kim Example,,,,Family,2030-01-01,2030-12-31,,F1,Child",
  "Alex Sample,alex@example.org,N0ALX,T,Individual,2020-01-01,,,,",
  "Lee Sample,,,,Old,2015-01-01,2015-12-31,Lapsed,,",
].join("\r\n");
const MAPPING = {
  name: "Name",
  email: "Email",
  callSign: "Call",
  licenseClass: "Class",
  membershipType: "Type",
  startDate: "Start",
  endDate: "End",
  status: "Status",
  household: "Family",
  householdRule: "Role",
};
let manager = "";
let shortId = "";

async function draft(text: string, clubId = clubA): Promise<string> {
  return withClub(clubId, async (tx) => {
    const id = await createMemberImport(tx, manager, "roster.csv", Buffer.from(text));
    await setImportMapping(tx, id, MAPPING);
    return id;
  });
}
async function importFile(text: string) {
  const id = await draft(text);
  await inA((tx) => startImport(tx, manager, id));
  await inA((tx) => runImport(tx, manager, id));
  return (await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!;
}
const tableCounts = () =>
  inA(async (tx) => ({
    people: (await tx.select().from(person)).length,
    records: (await tx.select().from(memberRecord)).length,
    terms: (await tx.select().from(membershipTerm)).length,
    households: (await tx.select().from(household)).length,
    members: (await tx.select().from(householdMember)).length,
  }));

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  manager = await inA(
    async (tx) => (await tx.insert(person).values({ clubId: clubA, name: "Pat Manager", email: "manager@example.org" }).returning({ id: person.id }))[0]!.id,
  );
  const familyId = await inA((tx) => createMembershipType(tx, "system", family));
  await inA((tx) => createMembershipType(tx, "system", { ...family, name: "Individual", priceCents: 2000, householdAllowed: false }));
  const old = await inA((tx) => createMembershipType(tx, "system", { ...family, name: "Old", householdAllowed: false }));
  await inA((tx) => retireMembershipType(tx, "system", old));
  shortId = await inA((tx) => createMembershipType(tx, "system", { ...family, name: "Short", householdAllowed: false }));
  await inA((tx) => createMembershipType(tx, "system", { ...family, name: "Duo" }));
  await inA((tx) => createMembershipType(tx, "system", { ...family, name: "Monthly", priceCents: 1200, proration: "monthly", householdAllowed: false }));
  await inA((tx) => createHouseholdRule(tx, "system", familyId, { name: "Spouse or partner", maxMembers: 1, priceCents: 1000, votes: true }));
  await inA((tx) => createHouseholdRule(tx, "system", familyId, { name: "Child", maxMembers: 1, priceCents: 0, votes: false }));
});

describe("running an import", () => {
  it("adds people, records, a household and terms with the household's prices, and audits the counts", async () => {
    const done = await importFile(GOOD);
    const counts = { rows: 5, newPeople: 5, matchedPeople: 0, records: 2, terms: 5, households: 1, householdMembers: 2, unchanged: 0 };
    expect(done).toMatchObject({ status: "done", counts, problems: [] });
    expect(done.finishedAt).toBeInstanceOf(Date);
    const terms = await inA((tx) =>
      tx
        .select({
          name: person.name,
          start: membershipTerm.startDate,
          end: membershipTerm.endDate,
          status: membershipTerm.status,
          price: membershipTerm.priceCents,
          rule: membershipTerm.householdRuleId,
        })
        .from(membershipTerm)
        .innerJoin(person, eq(person.id, membershipTerm.personId))
        .orderBy(asc(person.name)),
    );
    expect(terms.map(({ rule, ...t }) => ({ ...t, rule: Boolean(rule) }))).toEqual([
      // No expiry or status in the file: the expiry comes from the type's rules, then the status.
      { name: "Alex Sample", start: "2020-01-01", end: "2020-12-31", status: "lapsed", price: 2000, rule: false },
      { name: "Kim Example", start: "2030-01-01", end: "2030-12-31", status: "active", price: 0, rule: true },
      { name: "Lee Sample", start: "2015-01-01", end: "2015-12-31", status: "lapsed", price: 3000, rule: false },
      { name: "Pat Example", start: "2030-01-01", end: "2030-12-31", status: "active", price: 3000, rule: false },
      { name: "Sam Example", start: "2030-01-01", end: "2030-12-31", status: "active", price: 1000, rule: true },
    ]);
    const records = await inA((tx) =>
      tx.select({ callSign: memberRecord.callSign, licenseClass: memberRecord.licenseClass }).from(memberRecord).orderBy(asc(memberRecord.callSign)),
    );
    expect(records).toEqual([
      { callSign: "N0ALX", licenseClass: "T" },
      { callSign: "N0CALL", licenseClass: "E" },
    ]);
    const members = await inA((tx) => tx.select({ householdId: householdMember.householdId, rule: householdMember.householdRuleId }).from(householdMember));
    expect(members).toHaveLength(3);
    expect(new Set(members.map((m) => m.householdId)).size).toBe(1);
    expect(members.filter((m) => m.rule === null)).toHaveLength(1);
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "memberImport.run"), eq(auditEntry.targetId, done.id))),
    );
    expect(audit.map((a) => a.after)).toEqual([{ status: "done", ...counts }]);
  });

  it("adds nothing when the same file runs again", async () => {
    const before = await tableCounts();
    const again = await importFile(GOOD);
    expect(again).toMatchObject({
      status: "done",
      counts: { rows: 5, newPeople: 0, matchedPeople: 5, records: 0, terms: 0, households: 0, householdMembers: 0, unchanged: 5 },
    });
    expect(await tableCounts()).toEqual(before);
  });

  it("refuses to start an import with problems, and lists them by line", async () => {
    const id = await draft(
      [
        HEADER,
        "Ann Sample,,,,Student,2030-02-30,2030-12-31,,,", // unknown type, and a date that isn't one
        "Bo Sample,,,,Old,2030-01-01,2030-12-31,,,", // retired type on an active term
        "Pat Example,pat@example.org,N0XYZ,,,,,,,", // email of Pat, who has another call sign
        "Cy Sample,,,,Individual,2030-01-01,2030-12-31,,F2,", // a type without households
        "Di Sample,,,,Family,2030-01-01,2030-12-31,,F3,",
        "Ed Sample,,,,Family,2030-01-01,2030-12-31,,F3,Cousin", // no such rule
        "Fay Sample,,,,Family,2030-01-01,2030-12-31,,F3,Child",
        "Gus Sample,,,,Family,2030-01-01,2030-12-31,,F3,Child", // the rule allows one
        "Sam Example,sam@example.org,,,Family,2030-01-01,2030-12-31,,F4,", // already in Pat's household
        "Hal Sample,,,,Family,2030-01-01,2030-12-31,,F4,Child",
      ].join("\n"),
    );
    const plan = await inA((tx) => planImport(tx, id));
    expect(plan.problems).toEqual([
      { row: 2, field: "membershipType", code: "unknown" },
      { row: 2, field: "startDate", code: "invalid" },
      { row: 3, field: "membershipType", code: "retired" },
      { row: 4, field: "callSign", code: "differs" },
      { row: 5, field: "membershipType", code: "noHouseholds" },
      { row: 7, field: "householdRule", code: "unknown" },
      { row: 9, field: "householdRule", code: "full" },
      { row: 10, field: "household", code: "differs" },
    ]);
    expect(await fieldError(inA((tx) => startImport(tx, manager, id)))).toBe("problems:exist");
    expect((await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!.status).toBe("draft");
  });

  it("refuses an email shared by two people, and matches a name only without email or call sign", async () => {
    await inA((tx) =>
      tx.insert(person).values([
        { clubId: clubA, name: "Twin One", email: "twins@example.org" },
        { clubId: clubA, name: "Twin Two", email: "TWINS@example.org" },
      ]),
    );
    await inA((tx) => tx.insert(person).values({ clubId: clubA, name: "Quinn Sample" }));
    const id = await draft([HEADER, "Twin,twins@example.org,,,,,,,,", " quinn sample ,,,,,,,,,"].join("\n"));
    const plan = await inA((tx) => planImport(tx, id));
    expect(plan.problems).toEqual([{ row: 2, field: "email", code: "ambiguous" }]);
    expect(plan.rows[1]!.personId).not.toBeNull();
  });

  it("saves only its problems when the club changed after it was queued, and audits that it failed", async () => {
    const before = await tableCounts();
    const id = await draft([HEADER, "Jo Sample,,,,Short,2030-01-01,2030-12-31,,,"].join("\n"));
    await inA((tx) => startImport(tx, manager, id));
    await inA((tx) => retireMembershipType(tx, "system", shortId));
    await inA((tx) => runImport(tx, manager, id));
    const [failed] = await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id)));
    expect(failed).toMatchObject({ status: "failed", counts: null, problems: [{ row: 2, field: "membershipType", code: "retired" }] });
    expect(await tableCounts()).toEqual(before);
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "memberImport.run"), eq(auditEntry.targetId, id))),
    );
    expect(audit.map((a) => a.after)).toEqual([{ status: "failed", problems: 1 }]);
    // Running a finished import again does nothing.
    await inA((tx) => runImport(tx, manager, id));
    expect((await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id))))[0]!.updatedAt).toEqual(failed!.updatedAt);
  });

  it("queues the job with an audit entry of the planned counts, once", async () => {
    const id = await draft([HEADER, "Nia Sample,nia@example.org,,,,,,,,"].join("\n"));
    const counts = await inA((tx) => startImport(tx, manager, id));
    expect(counts).toMatchObject({ rows: 1, newPeople: 1 });
    const audit = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "memberImport.start"), eq(auditEntry.targetId, id))),
    );
    expect(audit.map((a) => a.after)).toEqual([counts]);
    const jobs = await listJobs(clubA);
    expect(jobs.filter((j) => j.name === MEMBER_IMPORT_JOB).length).toBeGreaterThan(0);
    expect(await fieldError(inA((tx) => startImport(tx, manager, id)))).toBe("status:notDraft");
    await withClub(clubA, (tx) =>
      memberImportJob({ id: randomUUID(), name: MEMBER_IMPORT_JOB, clubId: clubA, payload: { importId: id, actor: manager }, attempt: 1, tx }),
    );
    const [done] = await inA((tx) => tx.select().from(memberImport).where(eq(memberImport.id, id)));
    expect(done!.status).toBe("done");
    // Done: a second run of the job (a lost acknowledgement) adds nothing.
    const before = await tableCounts();
    await inA((tx) => runImport(tx, manager, id));
    expect(await tableCounts()).toEqual(before);
  });

  it("lets the call sign decide, fills a matched person's missing record, and refuses two rows for one person", async () => {
    const id = await draft(
      [
        HEADER,
        "Pat,alex@example.org,N0CALL,,,,,,,", // Pat by call sign, whatever the email says
        "Sam Example,sam@example.org,N0SAM,G,,,,,,", // Sam by email; Sam has no record yet
        "Pat again,pat@example.org,,,,,,,,", // Pat by email: already the first row's
      ].join("\n"),
    );
    const plan = await inA((tx) => planImport(tx, id));
    const pat = (await inA((tx) => tx.select().from(person).where(eq(person.email, "pat@example.org"))))[0]!;
    expect(plan.rows[0]!.personId).toBe(pat.id);
    expect(plan.rows[1]).toMatchObject({ addRecord: true });
    expect(plan.problems).toEqual([{ row: 4, field: "name", code: "samePerson" }]);
  });

  it("checks households against the ones people are already in, and counts their members", async () => {
    const id = await draft(
      [
        HEADER,
        "Pat Example,pat@example.org,N0CALL,,Duo,2030-01-01,2030-12-31,,H1,", // Pat is primary of a Family household
        "Ola Sample,,,,Family,2030-01-01,2030-12-31,,H2,",
        "Sam Example,sam@example.org,,,Family,2030-01-01,2030-12-31,,H2,Child", // Sam is in Pat's household
      ].join("\n"),
    );
    expect((await inA((tx) => planImport(tx, id))).problems).toEqual([
      { row: 2, field: "household", code: "differs" },
      { row: 4, field: "household", code: "differs" },
    ]);
    const full = await draft(
      [
        HEADER,
        "Pat Example,pat@example.org,N0CALL,,Family,2031-01-01,2031-12-31,,H3,",
        "Uma Sample,,,,Family,2031-01-01,2031-12-31,,H3,Child", // Pat's household already has its one child
      ].join("\n"),
    );
    expect((await inA((tx) => planImport(tx, full))).problems).toEqual([{ row: 3, field: "householdRule", code: "full" }]);
  });

  it("prices a prorated type as termFor does, and puts a matched person with a term already in a new household", async () => {
    const first = await importFile([HEADER, "Ray Sample,ray@example.org,,,Family,2030-07-01,2030-12-31,,,", "Val Sample,,,,Monthly,2030-07-01,,,,"].join("\n"));
    expect(first.status).toBe("done");
    const [val] = await inA((tx) =>
      tx
        .select({ price: membershipTerm.priceCents, end: membershipTerm.endDate })
        .from(membershipTerm)
        .innerJoin(person, eq(person.id, membershipTerm.personId))
        .where(eq(person.name, "Val Sample")),
    );
    expect(val).toEqual({ price: termFor({ ...family, proration: "monthly", priceCents: 1200 }, "2030-07-01", 1).priceCents, end: "2030-12-31" });
    const again = await importFile([HEADER, "Ray Sample,ray@example.org,,,Family,2030-07-01,2030-12-31,,R1,"].join("\n"));
    expect(again).toMatchObject({ status: "done", counts: { households: 1, terms: 0 } });
  });

  it("prices a term of someone already in a household by the rule they hold there", async () => {
    const [spouse] = await inA((tx) => tx.select().from(householdRule).where(eq(householdRule.name, "Spouse or partner")));
    const alone = await draft([HEADER, "Sam Example,sam@example.org,,,Family,2032-01-01,2032-12-31,,,"].join("\n"));
    const listed = await draft(
      [
        HEADER,
        "Pat Example,pat@example.org,N0CALL,,Family,2032-01-01,2032-12-31,,P1,",
        "Sam Example,sam@example.org,,,Family,2032-01-01,2032-12-31,,P1,Child",
      ].join("\n"),
    );
    for (const id of [alone, listed]) {
      const plan = await inA((tx) => planImport(tx, id));
      expect(plan.problems).toEqual([]);
      expect(plan.rows.find((r) => r.row.name === "Sam Example")!.term).toMatchObject({ householdRuleId: spouse!.id, priceCents: 1000 });
    }
  });

  it("waits for a draft to be queued, and keeps imports apart by club", async () => {
    const id = await draft([HEADER, "Mo Sample,,,,,,,,,"].join("\n"));
    expect(await fieldError(inA((tx) => runImport(tx, manager, id)))).toContain("isn't queued yet");
    expect(await fieldError(inB((tx) => planImport(tx, id)))).toBe("id:notFound");
    expect(await fieldError(inB((tx) => startImport(tx, manager, id)))).toBe("id:notFound");
  });
});
