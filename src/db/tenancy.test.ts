import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { PgDialect, pgSchema, text, uuid } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import { APP_ROLE, clubPolicy } from "./rls.ts";
import { club, clubIdColumn } from "./schema/index.ts";
import { decideRoleSwitch, withClub } from "./with-club.ts";

// A club-scoped table that exists only for this test, guarded the same way as real tables.
const testSchema = pgSchema("test_tenancy");
const item = testSchema.table("item", {
  id: uuid("id").primaryKey().defaultRandom(),
  clubId: clubIdColumn(),
  note: text("note").notNull(),
});

// The probe table's policy is the SQL clubPolicy() produces for a club_id table.
const policy = clubPolicy();
const dialect = new PgDialect();
const usingSql = dialect.sqlToQuery(policy.using!).sql;
const checkSql = dialect.sqlToQuery(policy.withCheck!).sql;

const clubA = randomUUID();
const clubB = randomUUID();
let itemB = "";

async function admin(query: string) {
  return getPool().query(query);
}

beforeAll(async () => {
  await migrate();
  await migrate();

  await admin(`
    create schema if not exists test_tenancy;
    create table if not exists test_tenancy.item (
      id uuid primary key default gen_random_uuid(),
      club_id uuid not null references public.club(id) on delete cascade,
      note text not null
    );
    alter table test_tenancy.item enable row level security;
    alter table test_tenancy.item force row level security;
    drop policy if exists club_isolation on test_tenancy.item;
    create policy club_isolation on test_tenancy.item
      as permissive for ${policy.for} using (${usingSql}) with check (${checkSql});
    do $$ begin
      if exists (select 1 from pg_roles where rolname = '${APP_ROLE}') then
        grant usage on schema test_tenancy to ${APP_ROLE};
        grant select, insert, update, delete on test_tenancy.item to ${APP_ROLE};
      end if;
    end $$;
  `);

  for (const [id, name] of [
    [clubA, "Sample Club A"],
    [clubB, "Sample Club B"],
  ] as const) {
    await withClub(id, async (tx) => {
      await tx.insert(club).values({ id, name });
      await tx.insert(item).values({ clubId: id, note: `${name} note` });
    });
  }
  itemB = await withClub(clubB, async (tx) => (await tx.select().from(item))[0]!.id);
});

afterAll(async () => {
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.delete(club).where(eq(club.id, id)));
  }
  await closeDb();
});

describe("pnpm db:migrate", () => {
  it("is safe to run again and applies nothing new", async () => {
    const count = async () =>
      Number((await admin("select count(*) as n from drizzle.__drizzle_migrations")).rows[0].n);
    const before = await count();
    await migrate();
    expect(await count()).toBe(before);
    expect(before).toBeGreaterThan(0);
  });

  it("enables and forces row-level security, with a policy, on every public table", async () => {
    const { rows } = await admin(`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
        (select count(*) from pg_policy p where p.polrelid = c.oid)::int as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by 1`);
    expect(rows.map((r) => r.name)).toContain("club");
    for (const row of rows) {
      expect(row, row.name).toMatchObject({ enabled: true, forced: true });
      expect(row.policies, row.name).toBeGreaterThan(0);
    }
  });
});

describe("withClub", () => {
  it("refuses to run unguarded when the connection role bypasses row-level security and the app role is missing", () => {
    expect(() => decideRoleSwitch(true, false)).toThrow(/myarc_app role is missing/);
    expect(decideRoleSwitch(true, true)).toBe(true);
    expect(decideRoleSwitch(false, false)).toBe(false);
  });

  it("rejects a club ID that is not a UUID", async () => {
    await expect(withClub("1 or 1=1", async () => 1)).rejects.toThrow(/UUID/);
  });

  it("sets app.club_id for the transaction and runs as a role that does not bypass row-level security", async () => {
    const result = await withClub(clubA, async (tx) => {
      const { rows } = await tx.execute<{ club: string; super: boolean; bypass: boolean }>(sql`
        select current_setting('app.club_id') as club, r.rolsuper as super, r.rolbypassrls as bypass
        from pg_roles r where r.rolname = current_user`);
      return rows[0];
    });
    expect(result).toEqual({ club: clubA, super: false, bypass: false });
  });

  it("reads only the club's own rows, even without a club filter", async () => {
    const rows = await withClub(clubA, async (tx) => ({
      clubs: await tx.select().from(club),
      items: await tx.select().from(item),
    }));
    expect(rows.clubs.map((c) => c.id)).toEqual([clubA]);
    expect(rows.items.map((i) => i.clubId)).toEqual([clubA]);
  });

  it("cannot update or delete another club's rows", async () => {
    const changed = await withClub(clubA, async (tx) => ({
      updated: await tx.update(item).set({ note: "changed" }).where(eq(item.id, itemB)).returning(),
      updatedAll: await tx.update(item).set({ note: "changed by A" }).returning(),
      deleted: await tx.delete(item).where(eq(item.id, itemB)).returning(),
      deletedClub: await tx.delete(club).where(eq(club.id, clubB)).returning(),
    }));
    expect(changed.updated).toHaveLength(0);
    expect(changed.updatedAll.map((i) => i.clubId)).toEqual([clubA]);
    expect(changed.deleted).toHaveLength(0);
    expect(changed.deletedClub).toHaveLength(0);

    const stillThere = await withClub(clubB, (tx) => tx.select().from(item));
    expect(stillThere).toEqual([{ id: itemB, clubId: clubB, note: "Sample Club B note" }]);
  });

  it("cannot insert a row for another club", async () => {
    await expect(
      withClub(clubA, (tx) => tx.insert(item).values({ clubId: clubB, note: "sneaky" })),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/row-level security/) } });
  });

  it("leaves no club visible to the app role outside withClub, on the same pooled connections", async () => {
    // Run withClub first so pooled connections have carried a club; the setting must not leak.
    await withClub(clubA, (tx) => tx.select().from(club));
    const client = await getPool().connect();
    try {
      await client.query("begin");
      const { rows } = await client.query(
        "select (r.rolsuper or r.rolbypassrls) as bypass from pg_roles r where r.rolname = current_user",
      );
      if (rows[0].bypass) await client.query(`set local role ${APP_ROLE}`);
      const setting = await client.query("select current_setting('app.club_id', true) as club");
      const clubs = await client.query("select count(*)::int as n from club");
      const items = await client.query("select count(*)::int as n from test_tenancy.item");
      expect([setting.rows[0].club ?? "", clubs.rows[0].n, items.rows[0].n]).toEqual(["", 0, 0]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("sees no rows when app.club_id is not set", async () => {
    const counts = await withClub(clubA, async (tx) => {
      await tx.execute(sql`select set_config('app.club_id', '', true)`);
      return { clubs: (await tx.select().from(club)).length, items: (await tx.select().from(item)).length };
    });
    expect(counts).toEqual({ clubs: 0, items: 0 });
  });
});
