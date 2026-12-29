import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, membershipTerm, membershipType, person, role, roleGrant, rolePermission, rosterPreference, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { ROSTER_FIELDS, ROSTER_LEVELS, type RosterField, type RosterLevel } from "@/lib/settings/club-values";
import { defaultRolePermissions, type Permission } from "@/lib/permissions";
import { writeSetting } from "@/lib/settings";
import {
  createMembershipTerm,
  createMembershipType,
  getRosterPreference,
  getRosterVisibility,
  MembershipError,
  rosterFor,
  rosterViewerLevel,
  setMembershipTermStatus,
  setRosterPreference,
  setRosterVisibility,
  updateMemberContact,
  updateMemberRecord,
  type MembershipTypeInput,
  type RosterPreference,
  type RosterVisibility,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const type = (name: string): MembershipTypeInput => ({
  name,
  priceCents: 2500,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
});

type Details = { name: string; email?: string; phone?: string; address?: string; callSign?: string };
async function addPerson(clubId: string, details: Details): Promise<string> {
  return withClub(clubId, async (tx) => {
    const { callSign, ...row } = details;
    const [{ id }] = (await tx.insert(person).values({ clubId, ...row }).returning({ id: person.id })) as [{ id: string }];
    if (callSign) await updateMemberRecord(tx, actor, id, { callSign, licenseClass: "E" });
    return id;
  });
}
async function addMember(clubId: string, typeId: string, details: Details): Promise<string> {
  const id = await addPerson(clubId, details);
  await withClub(clubId, (tx) => createMembershipTerm(tx, actor, { personId: id, membershipTypeId: typeId, joinDate: "2026-03-01", status: "active" }));
  return id;
}
async function addViewer(permissions: Permission[]): Promise<string> {
  const id = await addPerson(clubA, { name: `Viewer ${permissions.join(" ") || "none"}` });
  if (!permissions.length) return id;
  await inA(async (tx) => {
    const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
    await tx.insert(rolePermission).values(permissions.map((permission) => ({ roleId, permission })));
    await tx.insert(roleGrant).values({ roleId, personId: id });
  });
  return id;
}
const everyone = (level: RosterLevel) => Object.fromEntries(ROSTER_FIELDS.map((field) => [field, level])) as RosterVisibility;
const RANK: Record<RosterLevel, number> = { public: 0, members: 1, board: 2 };

const pat: Details = { name: "Pat Sample", email: "pat@example.org", phone: "555-0100", address: "1 Sample Street\nPhoenix AZ", callSign: "N0PAT" };
const patValues: Record<RosterField, string> = {
  name: "Pat Sample",
  callSign: "N0PAT",
  licenseClass: "E",
  membershipType: "Full",
  email: "pat@example.org",
  phone: "555-0100",
  address: "1 Sample Street\nPhoenix AZ",
};

let patId = "";
let viewers: { name: string; id: string | null; level: RosterLevel }[] = [];

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  const full = await inA((tx) => createMembershipType(tx, actor, type("Full")));
  patId = await addMember(clubA, full, pat);
  // Not listed: no term, a lapsed term, and a member of another club.
  await addPerson(clubA, { name: "Nora Applicant", email: "nora@example.org", callSign: "N0NOR" });
  const lapsed = await addMember(clubA, full, { name: "Lou Lapsed", email: "lou@example.org" });
  const [term] = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, lapsed)));
  await inA((tx) => setMembershipTermStatus(tx, actor, term!.id, "lapsed"));
  const otherType = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Full")));
  await addMember(clubB, otherType, { name: "Other Club Member", email: "other@example.org" });
  await withClub(clubB, (tx) => setRosterVisibility(tx, actor, everyone("public")));
  viewers = [
    { name: "signed out", id: null, level: "public" },
    { name: "signed in without directory.view", id: await addViewer([]), level: "public" },
    { name: "a member", id: await addViewer(["directory.view"]), level: "members" },
    { name: "the board", id: await addViewer(["directory.viewAll"]), level: "board" },
  ];
});

describe("roster.visibility", () => {
  it("defaults to members, with phone and address for the board", async () => {
    const fresh = randomUUID();
    await withClub(fresh, (tx) => tx.insert(club).values({ id: fresh, name: "Fresh Club" }));
    expect(await withClub(fresh, getRosterVisibility)).toEqual({
      name: "members",
      callSign: "members",
      licenseClass: "members",
      membershipType: "members",
      email: "members",
      phone: "board",
      address: "board",
    });
  });

  it("refuses a missing field, an unknown field or an unknown level, and audits a save", async () => {
    const missing: Partial<RosterVisibility> = everyone("members");
    delete missing.phone;
    expect(await fieldError(inA((tx) => setRosterVisibility(tx, actor, missing as RosterVisibility)))).toBe("visibility:invalid");
    expect(await fieldError(inA((tx) => setRosterVisibility(tx, actor, { ...everyone("members"), name: "everyone" as RosterLevel })))).toBe("visibility:invalid");
    expect(await fieldError(inA((tx) => setRosterVisibility(tx, actor, { ...everyone("members"), birthday: "public" } as RosterVisibility)))).toBe("visibility:invalid");
    await inA((tx) => setRosterVisibility(tx, actor, everyone("board")));
    expect(await inA(getRosterVisibility)).toEqual(everyone("board"));
    const audits = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, "roster.visibility"))).orderBy(auditEntry.seq));
    expect(audits.at(-1)?.after).toEqual({ value: everyone("board") });
  });
});

describe("directory.viewAll", () => {
  it("is held by the Administrator and Membership manager roles only", () => {
    const holders = Object.entries(defaultRolePermissions).filter(([, permissions]) => permissions.includes("directory.viewAll"));
    expect(holders.map(([key]) => key).sort()).toEqual(["administrator", "membershipManager"]);
  });
});

describe("rosterViewerLevel", () => {
  it("is public signed out or without directory.view, members with it, board with directory.viewAll", async () => {
    for (const viewer of viewers) expect(await inA((tx) => rosterViewerLevel(tx, viewer.id)), viewer.name).toBe(viewer.level);
  });
});

describe("rosterFor", () => {
  it("gives each viewer exactly the fields each visibility allows", async () => {
    for (const field of ROSTER_FIELDS) {
      for (const level of ROSTER_LEVELS) {
        // Only this field is below board, so the other viewers see it alone.
        await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("board"), [field]: level }));
        for (const viewer of viewers) {
          const roster = await inA((tx) => rosterFor(tx, viewer.id));
          const allowed = ROSTER_FIELDS.filter((f) => RANK[viewer.level] >= RANK[f === field ? level : "board"]);
          const label = `${field} ${level}, ${viewer.name}`;
          expect(roster.level, label).toBe(viewer.level);
          expect(roster.fields, label).toEqual(allowed);
          const expected = allowed.length ? [Object.fromEntries(allowed.map((f) => [f, patValues[f]]))] : [];
          expect(roster.rows, label).toEqual(expected);
        }
      }
    }
  });

  it("hides a member's hidden phone, email or address from everyone but the board", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("public")));
    for (const hidden of ["email", "phone", "address"] as const) {
      const key = `hide${hidden[0]!.toUpperCase()}${hidden.slice(1)}` as keyof RosterPreference;
      await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false, [key]: true }));
      for (const viewer of viewers) {
        const [row] = (await inA((tx) => rosterFor(tx, viewer.id))).rows;
        const label = `${hidden} hidden, ${viewer.name}`;
        expect(row?.[hidden], label).toBe(viewer.level === "board" ? patValues[hidden] : null);
        for (const shown of ROSTER_FIELDS.filter((f) => f !== hidden)) expect(row?.[shown], `${label}: ${shown}`).toBe(patValues[shown]);
      }
    }
    await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false, hidePhone: false, hideAddress: false }));
  });

  it("leaves out a row whose only visible value is hidden, and sorts hidden values last", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("board"), email: "public" }));
    await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: true }));
    expect((await inA((tx) => rosterFor(tx, null))).rows).toEqual([]);
    expect((await inA((tx) => rosterFor(tx, viewers[3]!.id))).rows.map((row) => row.email)).toEqual(["pat@example.org"]);
    await inA((tx) => setRosterPreference(tx, actor, patId, { hideEmail: false }));

    const order = randomUUID();
    await withClub(order, (tx) => tx.insert(club).values({ id: order, name: "Hidden Order Club" }));
    const typeId = await withClub(order, (tx) => createMembershipType(tx, actor, type("Full")));
    const aaron = await addMember(order, typeId, { name: "Aaron Sample", email: "aaron@example.org", phone: "555-0101" });
    await addMember(order, typeId, { name: "Zed Sample", email: "zed@example.org", phone: "555-0102" });
    await withClub(order, (tx) => setRosterPreference(tx, actor, aaron, { hideEmail: true }));
    await withClub(order, (tx) => setRosterVisibility(tx, actor, { ...everyone("board"), email: "public", phone: "public" }));
    // Aaron's hidden email would sort first; hidden, it sorts as empty, after Zed.
    expect((await withClub(order, (tx) => rosterFor(tx, null))).rows.map((row) => row.email)).toEqual(["zed@example.org", null]);
  });

  it("gives another club's viewer and preferences no effect", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("members")));
    const outsider = await addPerson(clubB, { name: "Board Elsewhere" });
    await withClub(clubB, async (tx) => {
      const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
      await tx.insert(rolePermission).values({ roleId, permission: "directory.viewAll" });
      await tx.insert(roleGrant).values({ roleId, personId: outsider });
      await setRosterPreference(tx, actor, outsider, { hideEmail: true, hidePhone: true, hideAddress: true });
    });
    expect(await inA((tx) => rosterViewerLevel(tx, outsider))).toBe("public");
    expect(await inA((tx) => rosterFor(tx, outsider))).toEqual({ level: "public", fields: [], rows: [] });
    const [row] = (await inA((tx) => rosterFor(tx, viewers[2]!.id))).rows;
    expect(row?.email).toBe("pat@example.org");
  });

  it("gives every viewer the public roster when the directory module is off", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, { ...everyone("board"), callSign: "public" }));
    await inA((tx) => writeSetting(tx, clubA, "club.modules", { directory: false }));
    for (const viewer of viewers) expect((await inA((tx) => rosterFor(tx, viewer.id))).fields, viewer.name).toEqual(["callSign"]);
    await inA((tx) => writeSetting(tx, clubA, "club.modules", {}));
  });

  it("gives person IDs only to a viewer with membership.view", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("public")));
    const manager = await addViewer(["directory.view", "membership.view"]);
    expect((await inA((tx) => rosterFor(tx, manager))).rows[0]?.personId).toBe(patId);
    for (const viewer of viewers) expect((await inA((tx) => rosterFor(tx, viewer.id))).rows[0], viewer.name).not.toHaveProperty("personId");
  });

  it("orders rows by the first field the viewer sees, and leaves out rows with nothing to show", async () => {
    const order = randomUUID();
    await withClub(order, (tx) => tx.insert(club).values({ id: order, name: "Order Club" }));
    const typeId = await withClub(order, (tx) => createMembershipType(tx, actor, type("Full")));
    await addMember(order, typeId, { name: "Alex Sample", callSign: "W0ZZZ" });
    await addMember(order, typeId, { name: "Zoe Sample", callSign: "K0AAA" });
    await addMember(order, typeId, { name: "Quinn Sample" });
    await withClub(order, (tx) => setRosterVisibility(tx, actor, { ...everyone("board"), callSign: "public" }));
    const roster = await withClub(order, (tx) => rosterFor(tx, null));
    expect(roster.rows).toEqual([{ callSign: "K0AAA" }, { callSign: "W0ZZZ" }]);
  });

  it("shows the first current type by name and lists no one of another club", async () => {
    await inA((tx) => setRosterVisibility(tx, actor, everyone("public")));
    const repeater = await inA((tx) => createMembershipType(tx, actor, type("Associate")));
    const kim = await addMember(clubA, repeater, { name: "Kim Sample" });
    const [fullType] = await inA((tx) => tx.select({ id: membershipType.id }).from(membershipType).where(eq(membershipType.name, "Full")));
    await inA((tx) => createMembershipTerm(tx, actor, { personId: kim, membershipTypeId: fullType!.id, joinDate: "2026-03-01", status: "active" }));
    const { rows } = await inA((tx) => rosterFor(tx, null));
    expect(rows.map((row) => [row.name, row.membershipType])).toEqual([
      ["Kim Sample", "Associate"],
      ["Pat Sample", "Full"],
    ]);
    const other = await withClub(clubB, (tx) => rosterFor(tx, null));
    expect(other.rows.map((row) => row.name)).toEqual(["Other Club Member"]);
  });
});

describe("roster preferences", () => {
  it("returns nothing hidden with no row, and null for a person not in the club", async () => {
    expect(await inA((tx) => getRosterPreference(tx, viewers[1]!.id!))).toEqual({ hideEmail: false, hidePhone: false, hideAddress: false });
    expect(await withClub(clubB, (tx) => getRosterPreference(tx, patId))).toBeNull();
    expect(await inA((tx) => getRosterPreference(tx, "not-a-uuid"))).toBeNull();
  });

  it("saves changes with one audit entry, writes nothing when nothing changed, and refuses another club's person", async () => {
    const sam = await addPerson(clubA, { name: "Sam Sample" });
    await inA((tx) => setRosterPreference(tx, sam, sam, { hidePhone: true }));
    await inA((tx) => setRosterPreference(tx, sam, sam, { hidePhone: true }));
    expect(await inA((tx) => getRosterPreference(tx, sam))).toEqual({ hideEmail: false, hidePhone: true, hideAddress: false });
    const audits = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.action, "rosterPreference.update"), eq(auditEntry.targetId, sam))),
    );
    expect(audits.map(({ actor, targetType, before, after }) => ({ actor, targetType, before, after }))).toEqual([
      { actor: sam, targetType: "roster_preference", before: { hidePhone: false }, after: { hidePhone: true } },
    ]);
    expect(await fieldError(withClub(clubB, (tx) => setRosterPreference(tx, actor, sam, { hideEmail: true })))).toBe("personId:notFound");
    expect(await fieldError(inA((tx) => setRosterPreference(tx, actor, sam, { hideEmail: "yes" as unknown as boolean })))).toBe("hideEmail:invalid");
    expect(await withClub(clubB, (tx) => tx.select().from(rosterPreference).where(eq(rosterPreference.personId, sam)))).toEqual([]);
  });
});

describe("updateMemberContact", () => {
  it("trims, keeps line breaks, empties to none, audits only what changed, and refuses too long or another club's person", async () => {
    const lee = await addPerson(clubA, { name: "Lee Sample" });
    await inA((tx) => updateMemberContact(tx, actor, lee, { phone: "  555-0199 ", address: "2 Sample Road\r\nPhoenix AZ  " }));
    const read = () => inA(async (tx) => (await tx.select({ phone: person.phone, address: person.address }).from(person).where(eq(person.id, lee)))[0]);
    expect(await read()).toEqual({ phone: "555-0199", address: "2 Sample Road\nPhoenix AZ" });
    await inA((tx) => updateMemberContact(tx, actor, lee, { phone: "555-0199" }));
    await inA((tx) => updateMemberContact(tx, actor, lee, { phone: "" }));
    expect(await read()).toEqual({ phone: null, address: "2 Sample Road\nPhoenix AZ" });
    const audits = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.action, "memberContact.update"), eq(auditEntry.targetId, lee))).orderBy(auditEntry.seq));
    expect(audits.map(({ targetType, before, after }) => ({ targetType, before, after }))).toEqual([
      { targetType: "person", before: { phone: null, address: null }, after: { phone: "555-0199", address: "2 Sample Road\nPhoenix AZ" } },
      { targetType: "person", before: { phone: "555-0199" }, after: { phone: null } },
    ]);
    expect(await fieldError(inA((tx) => updateMemberContact(tx, actor, lee, { phone: "5".repeat(41) })))).toBe("phone:tooLong");
    expect(await fieldError(inA((tx) => updateMemberContact(tx, actor, lee, { address: "a".repeat(501) })))).toBe("address:tooLong");
    expect(await fieldError(withClub(clubB, (tx) => updateMemberContact(tx, actor, lee, { phone: "555-0100" })))).toBe("personId:notFound");
    expect(await read()).toEqual({ phone: null, address: "2 Sample Road\nPhoenix AZ" });
    await inA((tx) => updateMemberContact(tx, actor, lee, { phone: "5".repeat(40), address: "a".repeat(500) }));
    expect(await read()).toEqual({ phone: "5".repeat(40), address: "a".repeat(500) });
  });
});

describe("the person and roster_preference tables", () => {
  const insert = (values: Partial<typeof person.$inferInsert>) =>
    inA((tx) => tx.insert(person).values({ clubId: clubA, name: "Long Sample", ...values })).then(
      () => "inserted",
      (error: { cause?: { constraint?: string } }) => error.cause?.constraint ?? String(error),
    );

  it("rejects a phone over 40 characters, an address over 500 and another club's person", async () => {
    expect(await insert({ phone: "5".repeat(41) })).toBe("person_phone_length");
    expect(await insert({ address: "a".repeat(501) })).toBe("person_address_length");
    expect(await insert({ phone: "5".repeat(40), address: "a".repeat(500) })).toBe("inserted");
    const other = await addPerson(clubB, { name: "Other Sample" });
    const refused = await inA((tx) => tx.insert(rosterPreference).values({ personId: other })).then(
      () => "inserted",
      (error: { cause?: { constraint?: string } }) => error.cause?.constraint ?? String(error),
    );
    expect(refused).toBe("roster_preference_person_fk");
  });
});
