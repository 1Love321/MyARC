// Migrations at start (docs/specs/upgrades.md). Each test runs its own migrations in its own
// schema, recorded in that schema's bookkeeping table, so the real migrations are untouched.
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { MIGRATION_LOCK, migrate, pendingMigrations, waitForMigrations, type MigrateOptions } from "./migrate.ts";

const root = mkdtempSync(join(tmpdir(), "myarc-migrate-"));
const schemas: string[] = [];

// A migrations folder in Drizzle's layout, with its own schema for tables and bookkeeping.
// Passing an existing schema rewrites that folder, as a newer image would bring more migrations.
function setup(migrations: string[][], existing?: string): MigrateOptions & { schema: string } {
  const schema = existing ?? `test_migrate_${randomBytes(4).toString("hex")}`;
  if (!existing) schemas.push(schema);
  const folder = join(root, schema);
  mkdirSync(join(folder, "meta"), { recursive: true });
  const entries = migrations.map((statements, idx) => {
    const tag = `${String(idx).padStart(4, "0")}_test`;
    writeFileSync(join(folder, `${tag}.sql`), statements.join("\n--> statement-breakpoint\n").replaceAll("S.", `${schema}.`));
    return { idx, version: "7", when: 1_000 + idx, tag, breakpoints: true };
  });
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ version: "7", dialect: "postgresql", entries }));
  return { schema, migrationsFolder: folder, migrationsSchema: schema };
}

async function query(sql: string): Promise<Record<string, unknown>[]> {
  return (await getPool().query(sql)).rows;
}

async function recorded(schema: string): Promise<number> {
  const [row] = await query(`select count(*)::int as n from ${schema}.__drizzle_migrations`);
  return Number(row!.n);
}

async function exists(table: string): Promise<boolean> {
  const [row] = await query(`select to_regclass('${table}') is not null as found`);
  return row!.found === true;
}

afterAll(async () => {
  for (const schema of schemas) await query(`drop schema if exists ${schema} cascade`);
  await closeDb();
  rmSync(root, { recursive: true, force: true });
});

const createProbe = ["create schema if not exists S", "create table S.probe (n int)", "insert into S.probe values (1)"];

describe("migrate()", () => {
  it("waits while another process holds the migration lock", async () => {
    const options = setup([createProbe]);
    const holder = await getPool().connect();
    try {
      await holder.query("select pg_advisory_lock(hashtext($1))", [MIGRATION_LOCK]);
      let done = false;
      const run = migrate(options).then(() => (done = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done).toBe(false);
      expect(await exists(`${options.schema}.probe`)).toBe(false);
      await holder.query("select pg_advisory_unlock(hashtext($1))", [MIGRATION_LOCK]);
      await run;
    } finally {
      holder.release();
    }
    expect(await recorded(options.schema)).toBe(1);
  });

  it("runs a migration once when two processes start at the same time", async () => {
    const options = setup([createProbe]);
    await Promise.all([migrate(options), migrate(options)]);
    expect(await recorded(options.schema)).toBe(1);
    expect(await query(`select n from ${options.schema}.probe`)).toEqual([{ n: 1 }]);
  });

  it("leaves the database unchanged when a migration fails", async () => {
    const options = setup([createProbe]);
    await migrate(options);
    // The next image brings two migrations: the first works, the second fails.
    setup([createProbe, ["create table S.half (n int)"], ["insert into S.probe values (2)", "select 1 / 0"]], options.schema);
    await expect(migrate(options)).rejects.toThrow();
    expect(await recorded(options.schema)).toBe(1);
    expect(await exists(`${options.schema}.half`)).toBe(false);
    expect(await query(`select n from ${options.schema}.probe`)).toEqual([{ n: 1 }]);
  });
});

describe("waiting for migrations", () => {
  it("counts the pending migrations, all of them before the first run", async () => {
    const options = setup([createProbe, ["create table S.second (n int)"]]);
    expect(await pendingMigrations(options)).toBe(2);
    await migrate(options);
    expect(await pendingMigrations(options)).toBe(0);
  });

  it("resolves once another process has applied the migrations", async () => {
    const options = setup([createProbe]);
    const waiting = waitForMigrations({ ...options, intervalMs: 50, timeoutMs: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await migrate(options);
    await expect(waiting).resolves.toBeUndefined();
  });

  it("says once that it is waiting, however often it checks", async () => {
    const options = setup([createProbe]);
    let said = 0;
    const waiting = waitForMigrations({ ...options, intervalMs: 20, timeoutMs: 10_000, onWait: () => said++ });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await migrate(options);
    await waiting;
    expect(said).toBe(1);
  });

  it("says nothing when no migration is pending", async () => {
    const options = setup([createProbe]);
    await migrate(options);
    let said = 0;
    await waitForMigrations({ ...options, onWait: () => said++ });
    expect(said).toBe(0);
  });

  it("gives up after the timeout", async () => {
    const options = setup([createProbe]);
    await expect(waitForMigrations({ ...options, intervalMs: 50, timeoutMs: 200 })).rejects.toThrow(/still pending/);
  });
});
