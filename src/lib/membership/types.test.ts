import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, membershipType, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  createMembershipType,
  getMembershipType,
  listMembershipTypes,
  MembershipTypeError,
  retireMembershipType,
  updateMembershipType,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);

const individual: MembershipTypeInput = {
  name: "Individual",
  priceCents: 2500,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "monthly",
  votes: true,
  eligibilityNotes: "Anyone with an interest in amateur radio.",
  householdAllowed: true,
};
const free: MembershipTypeInput = {
  name: "Honorary",
  priceCents: 0,
  termMonths: null,
  renewalModel: "anniversary",
  proration: "none",
  votes: false,
  eligibilityNotes: "",
  householdAllowed: false,
};

const auditFor = (tx: ClubTransaction, id: string) =>
  tx
    .select()
    .from(auditEntry)
    .where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id)))
    .orderBy(asc(auditEntry.seq));
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipTypeError ? `${error.field}:${error.code}` : String(error)),
  );
const dbError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: { cause?: { constraint?: string } }) => error.cause?.constraint,
  );

let individualId = "";
let freeId = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  individualId = await inA((tx) => createMembershipType(tx, actor, individual));
  freeId = await inA((tx) => createMembershipType(tx, actor, free));
});

describe("createMembershipType", () => {
  it("stores a free and a paid type side by side", async () => {
    const types = await inA((tx) => listMembershipTypes(tx));
    expect(types.map((t) => [t.name, t.priceCents])).toEqual([
      ["Honorary", 0],
      ["Individual", 2500],
    ]);
    expect(types[1]).toMatchObject({ ...individual, id: individualId, retiredAt: null });
  });

  it("audits the creation with the stored values", async () => {
    const [entry] = await inA((tx) => auditFor(tx, individualId));
    expect(entry).toMatchObject({ actor, action: "membershipType.create", targetType: "membership_type", before: null, after: individual });
  });

  it("trims the name", async () => {
    const id = await inA((tx) => createMembershipType(tx, actor, { ...individual, name: "  Student  " }));
    expect((await inA((tx) => getMembershipType(tx, id)))?.name).toBe("Student");
  });

  it.each<[string, Partial<MembershipTypeInput>]>([
    ["name:required", { name: "   " }],
    ["name:tooLong", { name: "x".repeat(101) }],
    ["name:taken", { name: "Individual" }],
    ["priceCents:negative", { priceCents: -1 }],
    ["priceCents:notWholeCents", { priceCents: 10.5 }],
    ["priceCents:tooLarge", { priceCents: 10_000_001 }],
    ["termMonths:outOfRange", { termMonths: 0 }],
    ["termMonths:outOfRange", { termMonths: 121 }],
    ["termMonths:wholeYears", { termMonths: 18 }],
    ["renewalModel:unknown", { renewalModel: "weekly" as never }],
    ["proration:unknown", { proration: "daily" as never }],
    ["proration:anniversary", { renewalModel: "anniversary", termMonths: 6, proration: "monthly" }],
    ["eligibilityNotes:tooLong", { eligibilityNotes: "x".repeat(2001) }],
  ])("rejects bad input with %s and writes nothing", async (expected, change) => {
    const before = (await inA((tx) => listMembershipTypes(tx, { includeRetired: true }))).length;
    expect(await fieldError(inA((tx) => createMembershipType(tx, actor, { ...individual, name: "New type", ...change })))).toBe(expected);
    expect((await inA((tx) => listMembershipTypes(tx, { includeRetired: true }))).length).toBe(before);
  });

  it("accepts an anniversary type of any whole number of months", async () => {
    const id = await inA((tx) => createMembershipType(tx, actor, { ...free, name: "Six months", termMonths: 6, priceCents: 1500 }));
    expect((await inA((tx) => getMembershipType(tx, id)))?.termMonths).toBe(6);
  });
});

describe("the database", () => {
  const raw = (values: Partial<typeof membershipType.$inferInsert>) =>
    dbError(inA((tx) => tx.insert(membershipType).values({ ...individual, clubId: clubA, name: randomUUID(), ...values })));

  it.each<[string, Partial<typeof membershipType.$inferInsert>]>([
    ["membership_type_price", { priceCents: -1 }],
    ["membership_type_term_months", { termMonths: 0 }],
    ["membership_type_renewal_model", { renewalModel: "weekly" as never }],
    ["membership_type_proration", { proration: "daily" as never }],
    ["membership_type_whole_years", { termMonths: 6 }],
    ["membership_type_anniversary_not_prorated", { renewalModel: "anniversary", proration: "monthly" }],
  ])("rejects a row breaking %s", async (constraint, values) => {
    expect(await raw(values)).toBe(constraint);
  });
});

describe("updateMembershipType", () => {
  it("changes the given fields and audits the values before and after", async () => {
    const id = await inA((tx) => createMembershipType(tx, actor, { ...individual, name: "Family" }));
    await inA((tx) => updateMembershipType(tx, "N0CALL", id, { priceCents: 3500, votes: false }));
    expect(await inA((tx) => getMembershipType(tx, id))).toMatchObject({ ...individual, name: "Family", priceCents: 3500, votes: false });
    const entries = await inA((tx) => auditFor(tx, id));
    expect(entries.at(-1)).toMatchObject({
      actor: "N0CALL",
      action: "membershipType.update",
      before: { priceCents: 2500, votes: true },
      after: { priceCents: 3500, votes: false },
    });
  });

  it("leaves a field given as undefined alone", async () => {
    await inA((tx) => updateMembershipType(tx, actor, individualId, { termMonths: undefined }));
    expect((await inA((tx) => getMembershipType(tx, individualId)))?.termMonths).toBe(12);
  });

  it("turns a name taken by a concurrent writer into name:taken", async () => {
    // The first writer holds its uncommitted row, so the second passes the name check and meets the unique constraint.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted = () => {};
    const ready = new Promise<void>((resolve) => (inserted = resolve));
    const first = inA(async (tx) => {
      await createMembershipType(tx, actor, { ...individual, name: "Race" });
      inserted();
      await held;
    });
    await ready;
    const second = fieldError(inA((tx) => createMembershipType(tx, actor, { ...individual, name: "Race" })));
    setTimeout(release, 200);
    await first;
    expect(await second).toBe("name:taken");
  });

  it("checks the changed type as a whole, and writes nothing when it fails", async () => {
    const auditBefore = (await inA((tx) => auditFor(tx, individualId))).length;
    // Switching a monthly-prorated type to anniversary breaks the proration rule.
    expect(await fieldError(inA((tx) => updateMembershipType(tx, actor, individualId, { renewalModel: "anniversary" })))).toBe("proration:anniversary");
    expect(await fieldError(inA((tx) => updateMembershipType(tx, actor, individualId, { name: "Honorary" })))).toBe("name:taken");
    expect(await inA((tx) => getMembershipType(tx, individualId))).toMatchObject({ renewalModel: "calendar_year", name: "Individual" });
    expect((await inA((tx) => auditFor(tx, individualId))).length).toBe(auditBefore);
  });

  it("rejects a type that is not in the club", async () => {
    expect(await fieldError(inB((tx) => updateMembershipType(tx, actor, individualId, { priceCents: 1 })))).toBe("id:notFound");
    expect(await fieldError(inA((tx) => updateMembershipType(tx, actor, "not-a-uuid", { priceCents: 1 })))).toBe("id:notFound");
    expect((await inA((tx) => getMembershipType(tx, individualId)))?.priceCents).toBe(2500);
  });
});

describe("retireMembershipType", () => {
  it("retires a type, keeps it, and audits it", async () => {
    const id = await inA((tx) => createMembershipType(tx, actor, { ...individual, name: "Charter" }));
    await inA((tx) => retireMembershipType(tx, actor, id));
    const retired = await inA((tx) => getMembershipType(tx, id));
    expect(retired?.retiredAt).toBeInstanceOf(Date);
    expect((await inA((tx) => listMembershipTypes(tx))).map((t) => t.id)).not.toContain(id);
    expect((await inA((tx) => listMembershipTypes(tx, { includeRetired: true }))).map((t) => t.id)).toContain(id);
    const entries = await inA((tx) => auditFor(tx, id));
    expect(entries.at(-1)).toMatchObject({ action: "membershipType.retire", before: { retiredAt: null }, after: { retiredAt: retired!.retiredAt!.toISOString() } });
  });

  it("can't change or retire a retired type", async () => {
    const id = await inA((tx) => createMembershipType(tx, actor, { ...individual, name: "Founding" }));
    await inA((tx) => retireMembershipType(tx, actor, id));
    expect(await fieldError(inA((tx) => retireMembershipType(tx, actor, id)))).toBe("id:retired");
    expect(await fieldError(inA((tx) => updateMembershipType(tx, actor, id, { priceCents: 1 })))).toBe("id:retired");
  });

  it("rejects a type that is not in the club", async () => {
    expect(await fieldError(inB((tx) => retireMembershipType(tx, actor, freeId)))).toBe("id:notFound");
    expect((await inA((tx) => getMembershipType(tx, freeId)))?.retiredAt).toBeNull();
  });
});

describe("cross-club isolation", () => {
  it("lists and returns only the club's own types", async () => {
    expect(await inB((tx) => listMembershipTypes(tx, { includeRetired: true }))).toEqual([]);
    expect(await inB((tx) => getMembershipType(tx, individualId))).toBeNull();
    expect(await inA((tx) => getMembershipType(tx, "not-a-uuid"))).toBeNull();
  });

  it("lets another club use the same name", async () => {
    const id = await inB((tx) => createMembershipType(tx, actor, individual));
    expect((await inB((tx) => listMembershipTypes(tx))).map((t) => t.id)).toEqual([id]);
  });
});
