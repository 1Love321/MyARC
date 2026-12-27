import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import messages from "../../../messages/en-US.json";
import { auditEntry, club, person, position, role, roleGrant, rolePermission, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { hasMessage } from "@/i18n/keys";
import {
  can,
  defaultRolePermissions,
  definePermissions,
  grantRole,
  isPermission,
  permissionCatalog,
  registerSubjectSource,
  revokeRole,
  RoleGrantError,
  seedDefaultRoles,
  type Permission,
} from ".";

const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
// Sample people and subjects; committees have no table yet, so their ID is made up.
const alice = randomUUID();
const bob = randomUUID();
const dave = randomUUID();
const otherClubPerson = randomUUID();
const treasurerPosition = randomUUID();
const repeaterCommittee = randomUUID();
const removeSources: (() => void)[] = [];

const roleId = (tx: ClubTransaction, key: string) =>
  tx.select({ id: role.id }).from(role).where(eq(role.key, key)).then((rows) => rows[0]!.id);
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const auditFor = (targetId: string) =>
  inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, targetId)).orderBy(auditEntry.seq));
// The PostgreSQL error code a failed query carries in its cause: 23503 foreign key, 23514 check.
const errorCode = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: { cause?: { code?: string } }) => error.cause?.code,
  );
const check = (personId: string, permission: Permission) => inA((tx) => can(tx, personId, permission));

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.insert(club).values({ id, name: "Sample Club" });
      await seedDefaultRoles(tx, actor);
    });
  }
  await inA((tx) =>
    tx.insert(person).values([
      { id: alice, clubId: clubA, name: "Alice N0CALL" },
      { id: bob, clubId: clubA, name: "Bob N0CALL" },
      { id: dave, clubId: clubA, name: "Dave N0CALL" },
    ]),
  );
  await inA((tx) => tx.insert(position).values({ id: treasurerPosition, clubId: clubA, name: "Treasurer" }));
  await withClub(clubB, (tx) => tx.insert(person).values({ id: otherClubPerson, clubId: clubB, name: "Carol N0CALL" }));
  // Stand-ins for the positions and committees modules: Bob holds Treasurer and sits on the repeater committee.
  removeSources.push(
    registerSubjectSource(async (_tx, personId) => (personId === bob ? { positions: [treasurerPosition] } : {})),
    registerSubjectSource(async (_tx, personId) => (personId === bob ? { committees: [repeaterCommittee] } : {})),
  );
});

afterAll(async () => {
  removeSources.forEach((remove) => remove());
  // Clubs stay: their audit entries are append-only.
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.delete(role).where(eq(role.clubId, id));
      await tx.delete(position).where(eq(position.clubId, id));
      await tx.delete(person).where(eq(person.clubId, id));
    });
  }
});

describe("permission catalog", () => {
  it("builds keys from a module and its names", () => {
    expect(definePermissions("sample", ["read", "write"])).toEqual(["sample.read", "sample.write"]);
  });

  it.each(permissionCatalog)("%s has a description in the message file", (key) => {
    expect(hasMessage(messages, `permissions.${key}`)).toBe(true);
  });

  it("has unique keys", () => {
    expect(new Set(permissionCatalog).size).toBe(permissionCatalog.length);
  });
});

describe("default roles", () => {
  it("are Administrator, Treasurer, Membership manager and Member, each named in the message file", () => {
    expect(Object.keys(defaultRolePermissions).sort()).toEqual(["administrator", "member", "membershipManager", "treasurer"]);
    for (const key of Object.keys(defaultRolePermissions)) expect(hasMessage(messages, `roles.${key}`)).toBe(true);
  });

  it("use only permissions from the catalog, and Administrator has all of them", () => {
    for (const permissions of Object.values(defaultRolePermissions)) expect(permissions.every(isPermission)).toBe(true);
    expect([...defaultRolePermissions.administrator!].sort()).toEqual([...permissionCatalog].sort());
  });

  it("are seeded per club from the data, with an audit entry each, and seeding again changes nothing", async () => {
    const before = await inA((tx) => tx.select().from(rolePermission));
    await inA((tx) => seedDefaultRoles(tx, actor));
    const after = await inA((tx) => tx.select().from(rolePermission));
    expect(after).toHaveLength(before.length);
    const treasurer = await inA(async (tx) =>
      tx.select({ p: rolePermission.permission }).from(rolePermission).where(eq(rolePermission.roleId, await roleId(tx, "treasurer"))),
    );
    expect(treasurer.map((row) => row.p).sort()).toEqual([...defaultRolePermissions.treasurer!].sort());
    const created = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "role.create")));
    expect(created).toHaveLength(4);
    expect(await withClub(clubB, (tx) => tx.select().from(role))).toHaveLength(4);
  });
});

describe("grants", () => {
  it("a role granted to a person gives that person its permissions", async () => {
    expect(await check(alice, "membership.manage")).toBe(false);
    await inA(async (tx) => grantRole(tx, actor, await roleId(tx, "membershipManager"), { person: alice }));
    expect(await check(alice, "membership.manage")).toBe(true);
    expect(await check(alice, "finance.post")).toBe(false);
    expect(await check(bob, "membership.manage")).toBe(false);
  });

  it("a role granted to a position gives its permissions to whoever holds the position", async () => {
    await inA(async (tx) => grantRole(tx, actor, await roleId(tx, "treasurer"), { position: treasurerPosition }));
    expect(await check(bob, "finance.post")).toBe(true);
    expect(await check(alice, "finance.post")).toBe(false);
    const treasurer = await inA((tx) => roleId(tx, "treasurer"));
    expect((await auditFor(treasurer)).filter((e) => e.action === "role.grant").map((e) => e.after)).toEqual([
      { personId: null, positionId: treasurerPosition, committeeId: null },
    ]);
  });

  it("a role granted to a committee gives its permissions to its members", async () => {
    const committeeRole = await inA(async (tx) => {
      const [created] = await tx.insert(role).values({ key: "repeaterCommittee", name: "Repeater committee" }).returning();
      await tx.insert(rolePermission).values({ roleId: created!.id, permission: "admin.positions" });
      await grantRole(tx, actor, created!.id, { committee: repeaterCommittee });
      return created!.id;
    });
    expect(await check(bob, "admin.positions")).toBe(true);
    expect(await check(alice, "admin.positions")).toBe(false);
    await inA((tx) => revokeRole(tx, actor, committeeRole, { committee: repeaterCommittee }));
    expect(await check(bob, "admin.positions")).toBe(false);
    const subject = { personId: null, positionId: null, committeeId: repeaterCommittee };
    expect((await auditFor(committeeRole)).map((e) => [e.action, e.after ?? e.before])).toEqual([
      ["role.grant", subject],
      ["role.revoke", subject],
    ]);
  });

  it("granting twice keeps one grant and one audit entry; revoking removes it and writes an audit entry", async () => {
    const member = await inA((tx) => roleId(tx, "member"));
    await inA((tx) => grantRole(tx, actor, member, { person: dave }));
    await inA((tx) => grantRole(tx, actor, member, { person: dave }));
    const grants = await inA((tx) => tx.select().from(roleGrant).where(and(eq(roleGrant.roleId, member), eq(roleGrant.personId, dave))));
    expect(grants).toHaveLength(1);
    expect(await check(dave, "directory.view")).toBe(true);

    await inA((tx) => revokeRole(tx, actor, member, { person: dave }));
    await inA((tx) => revokeRole(tx, actor, member, { person: dave }));
    expect(await check(dave, "directory.view")).toBe(false);

    const entries = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, member)).orderBy(auditEntry.seq));
    const forDave = entries.filter((e) => JSON.stringify(e.after ?? e.before).includes(dave));
    expect(forDave.map((e) => e.action)).toEqual(["role.grant", "role.revoke"]);
    expect(forDave[0]!.after).toEqual({ personId: dave, positionId: null, committeeId: null });
  });

  it("a grant rolls back with its transaction, audit entry included", async () => {
    const admin = await inA((tx) => roleId(tx, "administrator"));
    await expect(
      inA(async (tx) => {
        await grantRole(tx, actor, admin, { person: alice });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await check(alice, "admin.settings")).toBe(false);
    expect((await auditFor(admin)).filter((e) => e.action === "role.grant")).toHaveLength(0);
  });

  it("rejects a subject that is not exactly one person, position or committee", async () => {
    const member = await inA((tx) => roleId(tx, "member"));
    const bad = [{}, { person: alice, position: treasurerPosition }, { group: alice }, { person: "" }, { position: "N0CALL" }];
    for (const subject of bad) {
      await expect(inA((tx) => grantRole(tx, actor, member, subject as never))).rejects.toThrow(RoleGrantError);
    }
  });

  it("the database allows exactly one subject per grant", async () => {
    const member = await inA((tx) => roleId(tx, "member"));
    const rows = [{ roleId: member }, { roleId: member, personId: alice, positionId: treasurerPosition }];
    for (const row of rows) {
      expect(await errorCode(inA((tx) => tx.insert(roleGrant).values({ clubId: clubA, ...row })))).toBe("23514");
    }
  });

  it("rejects an unknown permission", async () => {
    await expect(check(alice, "launch.rockets" as Permission)).rejects.toThrow(TypeError);
  });
});

describe("cross-club isolation", () => {
  it("cannot grant another club's role or person", async () => {
    const roleInB = await withClub(clubB, (tx) => roleId(tx, "administrator"));
    await expect(inA((tx) => grantRole(tx, actor, roleInB, { person: alice }))).rejects.toThrow(RoleGrantError);
    const roleInA = await inA((tx) => roleId(tx, "administrator"));
    await expect(inA((tx) => grantRole(tx, actor, roleInA, { person: otherClubPerson }))).rejects.toThrow(RoleGrantError);
  });

  it("the database rejects a row pointing at another club's role or person", async () => {
    const roleInB = await withClub(clubB, (tx) => roleId(tx, "member"));
    const roleInA = await inA((tx) => roleId(tx, "member"));
    const attempts = [
      (tx: ClubTransaction) => tx.insert(rolePermission).values({ clubId: clubA, roleId: roleInB, permission: "admin.settings" }),
      (tx: ClubTransaction) => tx.insert(roleGrant).values({ clubId: clubA, roleId: roleInB, personId: alice }),
      (tx: ClubTransaction) => tx.insert(roleGrant).values({ clubId: clubA, roleId: roleInA, personId: otherClubPerson }),
    ];
    for (const attempt of attempts) expect(await errorCode(inA(attempt))).toBe("23503");
  });

  it("a grant in one club gives nothing in another", async () => {
    await withClub(clubB, async (tx) => grantRole(tx, actor, await roleId(tx, "administrator"), { person: otherClubPerson }));
    expect(await withClub(clubB, (tx) => can(tx, otherClubPerson, "admin.settings"))).toBe(true);
    expect(await check(otherClubPerson, "admin.settings")).toBe(false);
    expect(await inA((tx) => tx.select().from(roleGrant).where(eq(roleGrant.clubId, clubB)))).toHaveLength(0);
  });
});
