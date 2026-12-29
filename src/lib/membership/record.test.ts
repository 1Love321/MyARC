import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, memberRecord, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { arrlShare, createMembershipTerm, createMembershipType, getMemberRecord, MembershipError, updateMemberRecord, type MembershipTypeInput } from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const addPerson = (clubId: string, name: string) =>
  withClub(clubId, async (tx) => (await tx.insert(person).values({ clubId, name }).returning({ id: person.id }))[0]!.id);
const audits = (personId: string) =>
  inA((tx) =>
    tx
      .select()
      .from(auditEntry)
      .where(and(eq(auditEntry.action, "memberRecord.update"), eq(auditEntry.targetId, personId)))
      .orderBy(auditEntry.seq),
  );
const type = (votes: boolean): MembershipTypeInput => ({
  name: votes ? "Full" : "Associate",
  priceCents: 2500,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes,
  eligibilityNotes: "",
  householdAllowed: false,
});

let pat = "";
let lee = "";
let other = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  pat = await addPerson(clubA, "Pat Sample");
  lee = await addPerson(clubA, "Lee Sample");
  other = await addPerson(clubB, "Other Sample");
});

describe("the member_record table", () => {
  const insert = (values: Partial<typeof memberRecord.$inferInsert>) =>
    inA((tx) => tx.insert(memberRecord).values({ personId: pat, ...values })).then(
      () => "inserted",
      (error: { cause?: { constraint?: string } }) => error.cause?.constraint ?? String(error),
    );

  it("rejects a bad call sign, an unknown class, an ARRL expiry without membership and another club's person", async () => {
    expect(await insert({ callSign: "n0call" })).toBe("member_record_call_sign");
    expect(await insert({ licenseClass: "X" as "T" })).toBe("member_record_license_class");
    expect(await insert({ arrlExpiresOn: "2030-01-01" })).toBe("member_record_arrl_expiry");
    expect(await insert({ personId: other })).toBe("member_record_person_fk");
    const sam = await addPerson(clubA, "Sam Sample");
    const kim = await addPerson(clubA, "Kim Sample");
    await inA((tx) => tx.insert(memberRecord).values({ personId: sam, callSign: "N0SAM" }));
    expect(await insert({ personId: kim, callSign: "N0SAM" })).toBe("member_record_club_call_sign_unique");
    expect(await insert({ personId: sam })).toBe("member_record_club_person_unique");
  });
});

describe("member records", () => {
  it("returns an empty record for a person with no row, and null for a person not in the club", async () => {
    expect(await inA((tx) => getMemberRecord(tx, lee))).toEqual({
      personId: lee,
      callSign: null,
      licenseClass: null,
      licenseExpiresOn: null,
      arrlMember: false,
      arrlExpiresOn: null,
      fccRefreshedAt: null,
    });
    expect(await inA((tx) => getMemberRecord(tx, other))).toBeNull();
    expect(await inA((tx) => getMemberRecord(tx, "not-a-uuid"))).toBeNull();
  });

  it("creates and changes the record, audits only the changed fields, and skips a change that changes nothing", async () => {
    await inA((tx) => updateMemberRecord(tx, actor, pat, { callSign: " n0call ", licenseClass: "G", licenseExpiresOn: "2031-05-01", arrlMember: true }));
    expect(await inA((tx) => getMemberRecord(tx, pat))).toMatchObject({ callSign: "N0CALL", licenseClass: "G", licenseExpiresOn: "2031-05-01", arrlMember: true, arrlExpiresOn: null });
    await inA((tx) => updateMemberRecord(tx, actor, pat, { licenseClass: "E", callSign: "N0CALL" }));
    const [{ updatedAt } = { updatedAt: null }] = await inA((tx) => tx.select({ updatedAt: memberRecord.updatedAt }).from(memberRecord).where(eq(memberRecord.personId, pat)));
    await inA((tx) => updateMemberRecord(tx, actor, pat, { licenseClass: "E" }));
    expect(await inA((tx) => tx.select({ updatedAt: memberRecord.updatedAt }).from(memberRecord).where(eq(memberRecord.personId, pat)))).toEqual([{ updatedAt }]);
    await inA((tx) => updateMemberRecord(tx, actor, lee, { callSign: "", arrlMember: false }));
    expect(await inA((tx) => tx.select().from(memberRecord).where(eq(memberRecord.personId, lee)))).toEqual([]);
    expect(await audits(lee)).toEqual([]);
    const entries = await audits(pat);
    expect(entries.map((entry) => [entry.before, entry.after])).toEqual([
      [
        { callSign: null, licenseClass: null, licenseExpiresOn: null, arrlMember: false },
        { callSign: "N0CALL", licenseClass: "G", licenseExpiresOn: "2031-05-01", arrlMember: true },
      ],
      [{ licenseClass: "G" }, { licenseClass: "E" }],
    ]);
    expect(entries[0]).toMatchObject({ actor, targetType: "member_record" });
  });

  it("clears the ARRL expiry when ARRL membership is turned off, and an empty string means none", async () => {
    await inA((tx) => updateMemberRecord(tx, actor, pat, { arrlExpiresOn: "2028-12-31" }));
    await inA((tx) => updateMemberRecord(tx, actor, pat, { arrlMember: false, licenseExpiresOn: "" }));
    expect(await inA((tx) => getMemberRecord(tx, pat))).toMatchObject({ arrlMember: false, arrlExpiresOn: null, licenseExpiresOn: null });
  });

  it("refuses bad input, naming the field", async () => {
    const update = (changes: Parameters<typeof updateMemberRecord>[3], id = lee) => fieldError(inA((tx) => updateMemberRecord(tx, actor, id, changes)));
    expect(await update({ callSign: "N0 CALL" })).toBe("callSign:invalid");
    expect(await update({ callSign: "n0call" })).toBe("callSign:taken");
    expect(await update({ licenseClass: "Extra" as "E" })).toBe("licenseClass:unknown");
    expect(await update({ licenseExpiresOn: "2030-02-30" })).toBe("licenseExpiresOn:invalid");
    expect(await update({ licenseExpiresOn: "2030-13-01" })).toBe("licenseExpiresOn:invalid");
    expect(await update({ licenseExpiresOn: "2030-01-32" })).toBe("licenseExpiresOn:invalid");
    expect(await update({ licenseExpiresOn: "0000-01-01" })).toBe("licenseExpiresOn:invalid");
    expect(await update({ arrlMember: true, arrlExpiresOn: "soon" })).toBe("arrlExpiresOn:invalid");
    expect(await update({ arrlExpiresOn: "2030-01-01" })).toBe("arrlExpiresOn:notMember");
    expect(await update({ arrlMember: "yes" as unknown as boolean })).toBe("arrlMember:invalid");
    expect(await update({ callSign: "N0LEE" }, other)).toBe("personId:notFound");
    expect(await inA((tx) => getMemberRecord(tx, lee))).toMatchObject({ callSign: null, arrlMember: false });
  });

  it("doesn't return, change or count another club's record", async () => {
    await inB((tx) => updateMemberRecord(tx, actor, other, { callSign: "N0CALL", arrlMember: true }));
    expect(await inA((tx) => getMemberRecord(tx, other))).toBeNull();
    expect(await fieldError(inA((tx) => updateMemberRecord(tx, actor, other, { arrlMember: false })))).toBe("personId:notFound");
    expect(await inB((tx) => getMemberRecord(tx, other))).toMatchObject({ callSign: "N0CALL", arrlMember: true });
  });
});

describe("arrlShare", () => {
  it("counts voting members with a current ARRL membership", async () => {
    const clubId = randomUUID();
    const inC = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubId, fn);
    await inC((tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
    expect(await inC((tx) => arrlShare(tx))).toEqual({ voting: 0, arrl: 0, share: null });
    const full = await inC((tx) => createMembershipType(tx, actor, type(true)));
    const associate = await inC((tx) => createMembershipType(tx, actor, type(false)));
    const arrl: Record<string, Parameters<typeof updateMemberRecord>[3] | null> = {
      life: { arrlMember: true },
      future: { arrlMember: true, arrlExpiresOn: "2999-01-01" },
      past: { arrlMember: true, arrlExpiresOn: "2001-01-01" },
      none: null,
    };
    for (const [name, changes] of Object.entries(arrl)) {
      const id = await addPerson(clubId, name);
      await inC((tx) => createMembershipTerm(tx, actor, { personId: id, membershipTypeId: full, joinDate: "2026-01-01", status: "active" }));
      if (changes) await inC((tx) => updateMemberRecord(tx, actor, id, changes));
    }
    const nonVoting = await addPerson(clubId, "associate");
    await inC((tx) => createMembershipTerm(tx, actor, { personId: nonVoting, membershipTypeId: associate, joinDate: "2026-01-01", status: "active" }));
    await inC((tx) => updateMemberRecord(tx, actor, nonVoting, { arrlMember: true }));
    const pending = await addPerson(clubId, "pending");
    await inC((tx) => createMembershipTerm(tx, actor, { personId: pending, membershipTypeId: full, joinDate: "2026-01-01" }));
    await inC((tx) => updateMemberRecord(tx, actor, pending, { arrlMember: true }));
    expect(await inC((tx) => arrlShare(tx))).toEqual({ voting: 4, arrl: 2, share: 0.5 });
    // Another club's voting ARRL member is not counted here.
    const elsewhere = randomUUID();
    await withClub(elsewhere, (tx) => tx.insert(club).values({ id: elsewhere, name: "Sample Club" }));
    const theirType = await withClub(elsewhere, (tx) => createMembershipType(tx, actor, type(true)));
    const theirs = await addPerson(elsewhere, "theirs");
    await withClub(elsewhere, (tx) => createMembershipTerm(tx, actor, { personId: theirs, membershipTypeId: theirType, joinDate: "2026-01-01", status: "active" }));
    await withClub(elsewhere, (tx) => updateMemberRecord(tx, actor, theirs, { arrlMember: true }));
    expect(await withClub(elsewhere, (tx) => arrlShare(tx))).toEqual({ voting: 1, arrl: 1, share: 1 });
    expect(await inC((tx) => arrlShare(tx))).toEqual({ voting: 4, arrl: 2, share: 0.5 });
  });
});
