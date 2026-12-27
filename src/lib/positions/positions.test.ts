import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, positionTerm, role, roleGrant, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { can, defaultRolePermissions, grantRole, RoleGrantError, seedDefaultRoles, type Permission } from "@/lib/permissions";
import { createPosition, currentHolders, heldPositions, movePosition, PositionError, positionHistory } from ".";

// Sample people only. Clubs and their rows stay after the run: terms and audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const alice = randomUUID();
const bob = randomUUID();
const carol = randomUUID();
const otherClubPerson = randomUUID();
const treasurerPermissions = defaultRolePermissions.treasurer! as Permission[];

const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
// "Today" comes from the database, as heldPositions reads it, so the tests hold in any time zone.
let dbToday = "";
const today = () => dbToday;
const daysFromToday = (days: number) => new Date(Date.parse(`${dbToday}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const termIn = (id: string) => and(eq(positionTerm.clubId, clubA), eq(positionTerm.id, id));
const roleIdOf = async (tx: ClubTransaction, key: string) =>
  (
    await tx
      .select({ id: role.id })
      .from(role)
      .where(and(eq(role.clubId, clubA), eq(role.key, key)))
  )[0]!.id;
const errorCode = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: { cause?: { code?: string } }) => error.cause?.code,
  );
const passesAll = (personId: string, permissions: Permission[]) =>
  inA(async (tx) => {
    for (const permission of permissions) if (!(await can(tx, personId, permission))) return false;
    return true;
  });
const failsAll = (personId: string, permissions: Permission[]) =>
  inA(async (tx) => {
    for (const permission of permissions) if (await can(tx, personId, permission)) return false;
    return true;
  });

beforeAll(async () => {
  await migrate();
  dbToday = (await withClub(clubA, (tx) => tx.execute<{ today: string }>(sql`select current_date::text as today`))).rows[0]!.today;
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
      { id: carol, clubId: clubA, name: "Carol N0CALL" },
    ]),
  );
  await withClub(clubB, (tx) => tx.insert(person).values({ id: otherClubPerson, clubId: clubB, name: "Dave N0CALL" }));
});

describe("Treasurer handover (P0-08 done-when)", () => {
  it("moving the Treasurer position moves all treasurer access in one step", async () => {
    const treasurer = await inA(async (tx) => {
      const id = await createPosition(tx, actor, "Treasurer");
      await grantRole(tx, actor, await roleIdOf(tx, "treasurer"), {
        position: id,
      });
      await movePosition(tx, actor, id, alice, daysFromToday(-30));
      return id;
    });
    expect(await passesAll(alice, treasurerPermissions)).toBe(true);
    expect(await failsAll(bob, treasurerPermissions)).toBe(true);

    await inA((tx) => movePosition(tx, actor, treasurer, bob, today()));
    expect(await failsAll(alice, treasurerPermissions)).toBe(true);
    expect(await passesAll(bob, treasurerPermissions)).toBe(true);

    const history = await inA((tx) => positionHistory(tx, treasurer));
    expect(history.map((t) => [t.personName, t.startDate, t.endDate])).toEqual([
      ["Alice N0CALL", daysFromToday(-30), today()],
      ["Bob N0CALL", today(), null],
    ]);
    const entries = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, treasurer)).orderBy(auditEntry.seq));
    expect(entries.map((e) => e.action)).toEqual(["position.create", "position.move", "position.move"]);
    const [aliceTerm, bobTerm] = history;
    expect([entries[1]!.before, entries[1]!.after]).toEqual([
      { personId: null, termId: null },
      { personId: alice, termId: aliceTerm!.termId, date: daysFromToday(-30) },
    ]);
    expect([entries[2]!.before, entries[2]!.after]).toEqual([
      { personId: alice, termId: aliceTerm!.termId },
      { personId: bob, termId: bobTerm!.termId, date: today() },
    ]);
  });

  it("the end of one term and the start of the next roll back together", async () => {
    const id = await inA(async (tx) => {
      const created = await createPosition(tx, actor, "Rollback sample");
      await movePosition(tx, actor, created, alice, daysFromToday(-1));
      return created;
    });
    await expect(
      inA(async (tx) => {
        await movePosition(tx, actor, id, bob, today());
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect((await inA((tx) => positionHistory(tx, id))).map((t) => [t.personId, t.endDate])).toEqual([[alice, null]]);
  });

  it("a move dated in the future keeps the current holder until that date", async () => {
    const id = await inA(async (tx) => {
      const created = await createPosition(tx, actor, "Future sample");
      await grantRole(tx, actor, await roleIdOf(tx, "treasurer"), {
        position: created,
      });
      await movePosition(tx, actor, created, carol, daysFromToday(-1));
      await movePosition(tx, actor, created, alice, daysFromToday(7));
      return created;
    });
    expect(await passesAll(carol, treasurerPermissions)).toBe(true);
    expect(await failsAll(alice, treasurerPermissions)).toBe(true);
    expect((await inA((tx) => positionHistory(tx, id))).map((t) => t.personId)).toEqual([carol, alice]);
  });
});

describe("holding positions", () => {
  it("a person can hold several positions at once", async () => {
    const ids = await inA(async (tx) => {
      const created: string[] = [];
      for (const name of ["President", "Repeater trustee"]) {
        created.push(await createPosition(tx, actor, name));
        await movePosition(tx, actor, created.at(-1)!, carol, today());
      }
      return created;
    });
    expect((await inA((tx) => heldPositions(tx, carol))).positions).toEqual(expect.arrayContaining(ids));
    const held = (await inA((tx) => positionHistory(tx))).filter((t) => t.personId === carol && t.endDate === null);
    expect(held.map((t) => t.positionName)).toEqual(expect.arrayContaining(["President", "Repeater trustee"]));
  });

  it("the history lists every holder of every position, by position name then start date", async () => {
    const history = await inA((tx) => positionHistory(tx));
    const names = history.map((t) => t.positionName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(history.filter((t) => t.positionName === "Treasurer")).toHaveLength(2);
  });

  it("orders one position's terms by start date, not by when they were recorded", async () => {
    const id = await inA(async (tx) => {
      const created = await createPosition(tx, actor, "Order sample");
      await movePosition(tx, actor, created, alice, today());
      // An earlier term recorded afterwards, as when a club enters its past officers.
      await tx.insert(positionTerm).values({
        positionId: created,
        personId: bob,
        startDate: daysFromToday(-60),
        endDate: daysFromToday(-30),
      });
      return created;
    });
    expect((await inA((tx) => positionHistory(tx, id))).map((t) => t.personId)).toEqual([bob, alice]);
  });

  it("rejects bad moves", async () => {
    const id = await inA(async (tx) => {
      const created = await createPosition(tx, actor, "Secretary");
      await movePosition(tx, actor, created, alice, today());
      return created;
    });
    const bad: [string, string, string][] = [
      [id, alice, daysFromToday(1)], // already holds it
      [id, bob, daysFromToday(-1)], // before the open term's start
      [id, bob, "2027-02-30"],
      [id, bob, "soon"],
      [id, randomUUID(), today()],
      [randomUUID(), bob, today()],
      ["N0CALL", bob, today()],
    ];
    for (const [positionId, personId, date] of bad) {
      await expect(inA((tx) => movePosition(tx, actor, positionId, personId, date))).rejects.toThrow(PositionError);
    }
  });
});

describe("history is kept", () => {
  it("the database rejects deleting a term or rewriting it, but allows ending an open term", async () => {
    const [closed] = await inA((tx) =>
      tx
        .select()
        .from(positionTerm)
        .where(and(eq(positionTerm.clubId, clubA), isNotNull(positionTerm.endDate)))
        .limit(1),
    );
    const [open] = await inA((tx) =>
      tx
        .select()
        .from(positionTerm)
        .where(and(eq(positionTerm.clubId, clubA), isNull(positionTerm.endDate)))
        .limit(1),
    );
    expect(closed?.endDate).not.toBeNull();
    expect(open?.endDate).toBeNull();
    const attempts = [
      (tx: ClubTransaction) => tx.delete(positionTerm).where(termIn(closed!.id)),
      (tx: ClubTransaction) => tx.update(positionTerm).set({ personId: carol }).where(termIn(closed!.id)),
      (tx: ClubTransaction) => tx.update(positionTerm).set({ endDate: today() }).where(termIn(closed!.id)),
      (tx: ClubTransaction) => tx.update(positionTerm).set({ startDate: "2020-01-01" }).where(termIn(open!.id)),
      (tx: ClubTransaction) => tx.execute(sql`truncate position_term`),
    ];
    for (const attempt of attempts) expect(await errorCode(inA(attempt))).toBe("42501");
    expect(
      await errorCode(
        inA((tx) =>
          tx
            .update(positionTerm)
            .set({ endDate: daysFromToday(30) })
            .where(termIn(open!.id)),
        ),
      ),
    ).toBe("no error");
  });

  it("the database allows one open term per position and no end before the start", async () => {
    const id = await inA((tx) => createPosition(tx, actor, "Net manager"));
    await inA((tx) =>
      tx.insert(positionTerm).values({
        clubId: clubA,
        positionId: id,
        personId: alice,
        startDate: today(),
      }),
    );
    const second = inA((tx) =>
      tx.insert(positionTerm).values({
        clubId: clubA,
        positionId: id,
        personId: bob,
        startDate: today(),
      }),
    );
    expect(await errorCode(second)).toBe("23505");
    const backwards = inA((tx) =>
      tx.insert(positionTerm).values({
        clubId: clubA,
        positionId: id,
        personId: bob,
        startDate: today(),
        endDate: daysFromToday(-1),
      }),
    );
    expect(await errorCode(backwards)).toBe("23514");
  });
});

describe("cross-club isolation", () => {
  it("cannot move another club's person into a position, or move another club's position", async () => {
    const inB = await withClub(clubB, (tx) => createPosition(tx, actor, "Treasurer"));
    const inAPosition = await inA((tx) => createPosition(tx, actor, "Webmaster"));
    await expect(inA((tx) => movePosition(tx, actor, inAPosition, otherClubPerson, today()))).rejects.toThrow(PositionError);
    await expect(inA((tx) => movePosition(tx, actor, inB, alice, today()))).rejects.toThrow(PositionError);
    await expect(inA(async (tx) => grantRole(tx, actor, await roleIdOf(tx, "member"), { position: inB }))).rejects.toThrow(RoleGrantError);
  });

  it("the database rejects a term or grant pointing into another club", async () => {
    const inB = await withClub(clubB, (tx) => createPosition(tx, actor, "Webmaster"));
    const inAPosition = await inA((tx) => createPosition(tx, actor, "Historian"));
    const memberRole = await inA((tx) => roleIdOf(tx, "member"));
    const attempts = [
      (tx: ClubTransaction) =>
        tx.insert(positionTerm).values({
          clubId: clubA,
          positionId: inB,
          personId: alice,
          startDate: today(),
        }),
      (tx: ClubTransaction) =>
        tx.insert(positionTerm).values({
          clubId: clubA,
          positionId: inAPosition,
          personId: otherClubPerson,
          startDate: today(),
        }),
      (tx: ClubTransaction) => tx.insert(roleGrant).values({ clubId: clubA, roleId: memberRole, positionId: inB }),
    ];
    for (const attempt of attempts) expect(await errorCode(inA(attempt))).toBe("23503");
  });
});

describe("currentHolders (the positions screen, #22)", () => {
  it("lists every position by name with today's holder and term start, or none when vacant", async () => {
    const clubC = randomUUID();
    const erin = randomUUID();
    const frank = randomUUID();
    const rows = await withClub(clubC, async (tx) => {
      await tx.insert(club).values({ id: clubC, name: "Sample Club" });
      await tx.insert(person).values([
        { id: erin, clubId: clubC, name: "Erin N0CALL" },
        { id: frank, clubId: clubC, name: "Frank N0CALL" },
      ]);
      const treasurer = await createPosition(tx, actor, "Treasurer");
      await createPosition(tx, actor, "President");
      const secretary = await createPosition(tx, actor, "Secretary");
      await movePosition(tx, actor, treasurer, erin, daysFromToday(-30));
      const frankTerm = await movePosition(tx, actor, treasurer, frank, daysFromToday(-2));
      // movePosition returns the new term's ID.
      expect((await positionHistory(tx, treasurer)).at(-1)!.termId).toBe(frankTerm);
      // A move dated tomorrow: Erin still holds Secretary today.
      await movePosition(tx, actor, secretary, erin, daysFromToday(-1));
      await movePosition(tx, actor, secretary, frank, daysFromToday(1));
      // An open term given an end date by hand, then a new holder: both terms cover today; the later one counts.
      const vp = await createPosition(tx, actor, "Vice President");
      await movePosition(tx, actor, vp, erin, daysFromToday(-5));
      await tx.update(positionTerm).set({ endDate: daysFromToday(5) }).where(and(eq(positionTerm.positionId, vp), isNull(positionTerm.endDate)));
      await movePosition(tx, actor, vp, frank, daysFromToday(-1));
      return currentHolders(tx);
    });
    expect(rows.map(({ positionName, personName, startDate }) => ({ positionName, personName, startDate }))).toEqual([
      { positionName: "President", personName: null, startDate: null },
      { positionName: "Secretary", personName: "Erin N0CALL", startDate: daysFromToday(-1) },
      { positionName: "Treasurer", personName: "Frank N0CALL", startDate: daysFromToday(-2) },
      { positionName: "Vice President", personName: "Frank N0CALL", startDate: daysFromToday(-1) },
    ]);
    expect(rows[2]!.personId).toBe(frank);
    expect(await inA(currentHolders)).not.toContainEqual(expect.objectContaining({ personId: erin }));
  });
});
