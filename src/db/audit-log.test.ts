import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "./client.ts";
import { useScratchDatabase } from "./scratch-database.ts";
import { auditEntry, club, withClub } from "./index.ts";
import { listClubIds } from "./operator.ts";
import { GENESIS_HASH, hashEntry } from "../lib/audit/hash.ts";
import { recordAudit } from "../lib/audit/index.ts";
import { verifyChain, verifyClub } from "../lib/audit/verify.ts";

const run = promisify(execFile);
const clubA = randomUUID();
const clubB = randomUUID();
let dropDatabase: (() => Promise<void>) | undefined;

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

async function verifyCommand(...clubIds: string[]) {
  try {
    const { stdout } = await run(process.execPath, ["scripts/audit-verify.ts", ...clubIds]);
    return { code: 0, output: stdout };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, output: failed.stdout + failed.stderr };
  }
}

function sample(n: number) {
  return { actor: "N0CALL", action: "member.update", targetType: "member", targetId: `m${n}`, before: { dues: n }, after: { dues: n + 1 } };
}

// A database of its own: the all-clubs check below reads every club, so in the shared
// development database it would slow down with each run's leftover clubs (#152).
beforeAll(async () => {
  dropDatabase = await useScratchDatabase();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  }
});

afterAll(async () => {
  await dropDatabase?.();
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
    expect(verifyChain(rows)).toEqual({ ok: true, count: 20 });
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

describe("pnpm audit:verify", () => {
  it("exits 0 for intact chains, 1 naming an altered entry, and 1 naming the entry after a deleted one", async () => {
    expect(await verifyClub(clubA)).toEqual({ ok: true, count: 20 });
    let result = await verifyCommand(clubA, clubB);
    expect(result).toEqual({ code: 0, output: expect.stringContaining(`${clubA}: 20 entries, chain intact`) });

    await withTriggersOff(`update audit_entry set after = '{"dues": 999}' where club_id = $1 and seq = 5`, [clubA]);
    result = await verifyCommand(clubA, clubB);
    expect(result.code).toBe(1);
    expect(result.output).toContain(`${clubA}: entry 5 was altered`);
    expect(result.output).toContain(`${clubB}: 2 entries, chain intact`);

    await withTriggersOff("delete from audit_entry where club_id = $1 and seq in (5, 10)", [clubA]);
    result = await verifyCommand(clubA);
    expect(result).toEqual({ code: 1, output: expect.stringContaining(`${clubA}: entry 6 follows a missing entry`) });
  });

  it("exits 2 for a club ID that is not a UUID or not a club", async () => {
    expect(await verifyCommand("not-a-club")).toMatchObject({ code: 2, output: expect.stringContaining("not-a-club") });
    const unknown = randomUUID();
    expect(await verifyCommand(clubB, unknown)).toMatchObject({ code: 2, output: expect.stringContaining(`No club with ID ${unknown}`) });
  });

  it("with no club IDs, checks every club only when the connection role can see every club", async () => {
    const { rows } = await getPool().query("select rolsuper or rolbypassrls as bypass from pg_roles where rolname = current_user");
    const result = await verifyCommand();
    if (rows[0].bypass) {
      // Only this file's clubs: the run time must not grow with clubs earlier runs left (#152).
      expect((await listClubIds()).toSorted()).toEqual([clubA, clubB].toSorted());
      expect(result.code).toBe(1);
      expect(result.output).toContain(`${clubA}: entry 6 follows a missing entry`);
      expect(result.output).toContain(`${clubB}: 2 entries, chain intact`);
    } else {
      await expect(listClubIds()).rejects.toThrow(/pass club IDs/);
      expect(result).toMatchObject({ code: 2, output: expect.stringContaining("pass club IDs") });
    }
  });

  it("exits 2, not 1, when the database cannot be reached", async () => {
    // The child inherits this process's environment; the pool here is already connected.
    const saved = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://nobody:none@127.0.0.1:1/none";
    try {
      expect(await verifyCommand(clubB)).toMatchObject({ code: 2, output: expect.stringContaining("Could not check") });
      expect(await verifyCommand()).toMatchObject({ code: 2, output: expect.stringContaining("Could not list clubs") });
    } finally {
      if (saved === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = saved;
    }
  });
});
