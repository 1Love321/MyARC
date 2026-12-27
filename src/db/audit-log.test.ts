import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import { auditEntry, club, withClub } from "./index.ts";
import { GENESIS_HASH, hashEntry } from "../lib/audit/hash.ts";
import { recordAudit } from "../lib/audit/index.ts";

const clubA = randomUUID();
const clubB = randomUUID();

// Runs SQL as the connection role with the append-only triggers disabled, in one
// transaction: ALTER TABLE holds an exclusive lock, so no other test sees them disabled.
async function withTriggersOff(query: string, params: unknown[]) {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query("alter table audit_entry disable trigger user");
    await client.query("select set_config('app.club_id', $1, true)", [params[0]]);
    await client.query(query, params);
    await client.query("alter table audit_entry enable trigger user");
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function sample(n: number) {
  return { actor: "N0CALL", action: "member.update", targetType: "member", targetId: `m${n}`, before: { dues: n }, after: { dues: n + 1 } };
}

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  }
});

afterAll(async () => {
  for (const id of [clubA, clubB]) {
    await withTriggersOff("delete from audit_entry where club_id = $1", [id]);
    await withClub(id, (tx) => tx.delete(club).where(eq(club.id, id)));
  }
  await closeDb();
});

describe("audit_entry", () => {
  it("rejects UPDATE, DELETE and TRUNCATE, also for the table owner", async () => {
    await withClub(clubB, (tx) => recordAudit(tx, sample(0)));
    await expect(withClub(clubB, (tx) => tx.update(auditEntry).set({ actor: "someone else" }))).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/append-only: UPDATE/) },
    });
    await expect(withClub(clubB, (tx) => tx.delete(auditEntry))).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/append-only: DELETE/) },
    });
    // As the connection role (the table owner), with the club set so its rows are visible.
    const owner = await getPool().connect();
    try {
      for (const statement of ["update audit_entry set actor = 'x'", "delete from audit_entry", "truncate audit_entry"]) {
        await owner.query("begin");
        await owner.query("select set_config('app.club_id', $1, true)", [clubB]);
        await expect(owner.query(statement)).rejects.toThrow(/append-only/);
        await owner.query("rollback");
      }
    } finally {
      owner.release();
    }
    const rows = await withClub(clubB, (tx) => tx.select().from(auditEntry));
    expect(rows).toHaveLength(1);
  });
});

describe("recordAudit", () => {
  it("keeps one chain for a club when 20 writers append at once", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, n) => withClub(clubA, (tx) => recordAudit(tx, sample(n)))));
    const rows = await withClub(clubA, (tx) => tx.select().from(auditEntry).orderBy(asc(auditEntry.seq)));
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 20 }, (_, n) => n + 1));
    expect(rows[0]!.prevHash).toBe(GENESIS_HASH);
    for (const row of rows) expect(row.hash).toBe(hashEntry(row));
    for (const [i, row] of rows.entries()) expect(row.prevHash).toBe(i === 0 ? GENESIS_HASH : rows[i - 1]!.hash);
  });

  it("writes into the transaction's own club and rolls back with it", async () => {
    await expect(
      withClub(clubB, async (tx) => {
        await recordAudit(tx, sample(1));
        throw new Error("change failed");
      }),
    ).rejects.toThrow("change failed");
    const rows = await withClub(clubB, (tx) => tx.select().from(auditEntry));
    expect(rows.map((r) => [r.clubId, r.seq])).toEqual([[clubB, 1]]);
  });

  it("rejects before and after values that are not JSON objects", async () => {
    const notObject = { ...sample(1), after: "42" } as unknown as Parameters<typeof recordAudit>[1];
    await expect(withClub(clubB, (tx) => recordAudit(tx, notObject))).rejects.toThrow(/JSON objects/);
  });

  it("returns the stored entry", async () => {
    const entry = await withClub(clubB, (tx) => recordAudit(tx, { actor: "system", action: "club.create", targetType: "club" }));
    expect(entry).toMatchObject({ clubId: clubB, seq: 2, targetId: null, before: null, after: null });
  });
});
