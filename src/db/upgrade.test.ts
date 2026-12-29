// Upgrading keeps all data (P0-15, docs/specs/about-and-upgrade.md). An empty database is
// migrated to an earlier release's schema, filled with sample data, then upgraded release by
// release to the current migrations; every row loaded must still be there, unchanged.
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GENESIS_HASH, hashEntry, type HashedFields } from "../lib/audit/hash.ts";
import { verifyChain } from "../lib/audit/verify.ts";
import { databaseUrl } from "./client.ts";
import { migrate, pendingMigrations } from "./migrate.ts";

const DRIZZLE = join(import.meta.dirname, "../../drizzle");
const journal = JSON.parse(readFileSync(join(DRIZZLE, "meta", "_journal.json"), "utf8")) as {
  entries: { idx: number; tag: string }[];
};

// No release is tagged yet; these are the last migrations each earlier release shipped.
const RELEASES = { first: "0003_setting", second: "0005_roles" } as const;

const root = mkdtempSync(join(tmpdir(), "myarc-upgrade-"));

/** A fixture migration set: the real migrations up to and including `lastTag`, with a shortened journal. */
function releaseFolder(lastTag: string): string {
  const last = journal.entries.findIndex((entry) => entry.tag === lastTag);
  if (last < 0) throw new Error(`No migration ${lastTag} in drizzle/`);
  const entries = journal.entries.slice(0, last + 1);
  const folder = join(root, lastTag);
  mkdirSync(join(folder, "meta"), { recursive: true });
  for (const { tag } of entries) copyFileSync(join(DRIZZLE, `${tag}.sql`), join(folder, `${tag}.sql`));
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  return folder;
}

const name = `myarc_upgrade_${randomUUID().replaceAll("-", "")}`;
const url = new URL(databaseUrl());
url.pathname = `/${name}`;
const connectionString = url.toString();
let db: pg.Client;

async function onBase(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  await onBase(`create database ${name}`);
  db = new pg.Client({ connectionString });
  await db.connect();
});

afterAll(async () => {
  await db?.end();
  await onBase(`drop database if exists ${name} with (force)`);
  rmSync(root, { recursive: true, force: true });
});

/** Every table's rows, read with the columns the table has now, in a stable order. */
async function snapshot(): Promise<Map<string, { columns: string[]; rows: unknown[] }>> {
  const { rows: columns } = await db.query<{ table: string; column: string }>(
    `select table_name as table, column_name as column from information_schema.columns
     where table_schema = 'public' order by table_name, ordinal_position`,
  );
  const tables = new Map<string, string[]>();
  for (const { table, column } of columns) tables.set(table, [...(tables.get(table) ?? []), column]);
  return readTables(tables);
}

async function readTables(tables: Map<string, string[]>) {
  const result = new Map<string, { columns: string[]; rows: unknown[] }>();
  for (const [table, columns] of tables) {
    const list = columns.map((column) => `"${column}"`).join(", ");
    const { rows } = await db.query<{ rows: unknown[] | null }>(
      `select json_agg(r order by r::text) as rows from (select ${list} from "${table}") r`,
    );
    result.set(table, { columns, rows: rows[0]!.rows ?? [] });
  }
  return result;
}

type Row = Record<string, unknown>;

/**
 * Every row in before is still there, unchanged, and no other row appeared, except rows a
 * migration adds on purpose: those matching `added` for their table are returned to check.
 */
async function expectIntact(before: Map<string, { columns: string[]; rows: unknown[] }>, added: Record<string, (row: Row) => boolean> = {}) {
  const after = await readTables(new Map([...before].map(([table, { columns }]) => [table, columns])));
  const extra: Record<string, Row[]> = {};
  for (const [table, { rows }] of before) {
    const isAdded = added[table] ?? (() => false);
    const all = after.get(table)!.rows as Row[];
    extra[table] = all.filter(isAdded);
    expect({ table, rows: all.filter((row) => !isAdded(row)) }).toEqual({ table, rows });
  }
  return extra;
}

const club = randomUUID();

async function auditEntries(count: number, from: number, prevHash: string): Promise<string> {
  let prev = prevHash;
  for (let seq = from; seq < from + count; seq++) {
    const entry: HashedFields = {
      clubId: club,
      seq,
      actor: "N0CALL",
      action: "setting.update",
      targetType: "setting",
      targetId: `club.name.${seq}`,
      before: { value: seq },
      after: { value: seq + 1 },
      createdAt: new Date(Date.UTC(2026, 0, seq)),
      prevHash: prev,
    };
    const hash = hashEntry(entry);
    await db.query(
      `insert into audit_entry (club_id, seq, actor, action, target_type, target_id, before, after, created_at, prev_hash, hash)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [club, seq, entry.actor, entry.action, entry.targetType, entry.targetId, entry.before, entry.after, entry.createdAt, prev, hash],
    );
    prev = hash;
  }
  return prev;
}

describe("upgrading across releases", () => {
  it("keeps every row from the first release through the current migrations", async () => {
    // Release one: clubs, the audit log and settings.
    await migrate({ connectionString, migrationsFolder: releaseFolder(RELEASES.first) });
    await db.query("insert into club (id, name) values ($1, 'Sample Radio Club')", [club]);
    await db.query(
      `insert into setting (club_id, key, value, is_secret) values
       ($1, 'club.address', '"https://club.example.org"', false),
       ($1, 'email.from', '{"name": "Sample Radio Club", "address": "club@example.org"}', false)`,
      [club],
    );
    const lastHash = await auditEntries(2, 1, GENESIS_HASH);
    const first = await snapshot();
    expect([...first.keys()].sort()).toEqual(["audit_entry", "club", "setting"]);

    // Release two: sign-in and roles.
    await migrate({ connectionString, migrationsFolder: releaseFolder(RELEASES.second) });
    await expectIntact(first);
    const user = randomUUID();
    await db.query(
      `insert into "user" (id, club_id, name, email, email_verified) values ($1, $2, 'Sample Member', 'n0call@example.org', true)`,
      [user, club],
    );
    await db.query(`insert into person (club_id, name, email, user_id) values ($1, 'Sample Member', 'n0call@example.org', $2)`, [club, user]);
    await db.query(`insert into role (club_id, key, name) values ($1, 'administrator', null)`, [club]);
    await auditEntries(1, 3, lastHash);
    const second = await snapshot();
    expect(second.get("person")!.rows).toHaveLength(1);

    // The current migrations.
    await migrate({ connectionString });
    // 0019_approvals gives the administrator role the new membership.approve permission.
    const added = await expectIntact(second, { role_permission: (row) => row.permission === "membership.approve" });
    const { rows: administrator } = await db.query<{ id: string }>(`select id from role where club_id = $1 and key = 'administrator'`, [club]);
    expect(added.role_permission).toEqual([{ club_id: club, role_id: administrator[0]!.id, permission: "membership.approve" }]);
    expect(await pendingMigrations({ connectionString })).toBe(0);

    const { rows } = await db.query(`select * from audit_entry where club_id = $1 order by seq`, [club]);
    const chain = verifyChain(
      rows.map((row) => ({
        clubId: row.club_id,
        seq: Number(row.seq),
        actor: row.actor,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        before: row.before,
        after: row.after,
        createdAt: row.created_at,
        prevHash: row.prev_hash,
        hash: row.hash,
      })),
    );
    expect(chain).toEqual({ ok: true, count: 3 });
  });

  it("names a real migration as each release's last", () => {
    const tags = journal.entries.map((entry) => entry.tag);
    const first = tags.indexOf(RELEASES.first);
    const second = tags.indexOf(RELEASES.second);
    expect(first).toBeGreaterThanOrEqual(0);
    // Two releases' worth of migrations: each upgrade step applies at least one.
    expect(second).toBeGreaterThan(first);
    expect(tags.length - 1).toBeGreaterThan(second);
  });
});
