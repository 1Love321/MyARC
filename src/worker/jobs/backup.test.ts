// Backups and restores (docs/specs/backups.md). The round trip runs real pg_dump, pg_restore
// and psql against PostgreSQL; it needs client tools at least as new as the server, so where
// they are older it is skipped here and proved by docker/check-volumes.sh in CI's docker job.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { club, withClub } from "@/db";
import { scheduleJob } from "../../lib/jobs/index.ts";
import { setSetting } from "../../lib/settings/index.ts";
import { RowSecurityError, backupDatabaseUrl } from "../../db/backup.ts";
import { migrate } from "../../db/migrate.ts";
import { createScratchDatabase } from "../../db/scratch-database.ts";
import { settingRegistry } from "../../lib/settings/registry.ts";
import { RestoreRefusedError, restoreBackup } from "../restore.ts";
import { BACKUPS_DIR, assertOutsideApp, backupForClub, createBackup, pruneBackups, scheduleBackups } from "./backup.ts";

vi.mock("../../lib/jobs/index.ts", async (original) => ({ ...(await original<object>()), scheduleJob: vi.fn(async () => {}) }));

async function sampleClub(): Promise<string> {
  const id = randomUUID();
  await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  return id;
}

const root = mkdtempSync(join(tmpdir(), "myarc-backup-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function psql(url: string, query: string): string {
  const out = spawnSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-Atc", query], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(out.stderr || String(out.error));
  return out.stdout.trim();
}

function major(command: string, args: string[]): number {
  const out = spawnSync(command, args, { encoding: "utf8" });
  return out.status === 0 ? Number(/(\d+)/.exec(out.stdout)?.[1] ?? 0) : 0;
}

const adminUrl = backupDatabaseUrl();
const serverMajor = (() => {
  try {
    return Math.floor(Number(psql(adminUrl, "show server_version_num")) / 10000);
  } catch {
    return Infinity;
  }
})();
const roleCan = (attributes: string) => {
  try {
    return psql(adminUrl, `select ${attributes} from pg_roles where rolname = current_user`) === "t";
  } catch {
    return false;
  }
};
// Backups read every club, so the login must bypass row-level security, as in CI and Docker.
const bypassesRls = roleCan("rolsuper or rolbypassrls");
// The dump tests create databases of their own (#108), so the login must be allowed to.
const toolsReady =
  bypassesRls && roleCan("rolsuper or rolcreatedb") && major("pg_dump", ["--version"]) >= serverMajor && major("pg_restore", ["--version"]) >= serverMajor;

describe("a database login held to row-level security", () => {
  it.runIf(!bypassesRls || roleCan("rolsuper or rolcreaterole"))("is refused by backup and restore with a clear message", async () => {
    const role = `myarc_rls_probe_${randomUUID().slice(0, 8)}`;
    const url = new URL(adminUrl);
    if (bypassesRls) {
      psql(adminUrl, `create role ${role} login password 'probe-only' nosuperuser nobypassrls`);
      Object.assign(url, { username: role, password: "probe-only" });
    }
    try {
      const backupsDir = mkdtempSync(join(root, "rls-"));
      await expect(createBackup({ keep: 1, backupsDir, databaseUrl: url.toString() })).rejects.toBeInstanceOf(RowSecurityError);
      expect(readdirSync(backupsDir)).toEqual([]);
      writeFileSync(join(backupsDir, "myarc-backup-20261201T030000Z.tar.gz"), "");
      await expect(restoreBackup("myarc-backup-20261201T030000Z.tar.gz", { backupsDir, databaseUrl: url.toString() })).rejects.toThrow(/row-level security/);
    } finally {
      if (bypassesRls) psql(adminUrl, `drop role ${role}`);
    }
  });
});

describe("pruneBackups", () => {
  it("keeps the newest archives up to the retention setting and leaves other files alone", async () => {
    const dir = mkdtempSync(join(root, "prune-"));
    const names = ["20261201T030000Z", "20261202T030000Z", "20261203T030000Z", "20261204T030000Z"].map((s) => `myarc-backup-${s}.tar.gz`);
    for (const name of [...names, "notes.txt"]) writeFileSync(join(dir, name), "");
    expect(await pruneBackups(dir, 2)).toEqual(names.slice(0, 2));
    expect(readdirSync(dir).sort()).toEqual([...names.slice(2), "notes.txt"]);
  });
});

describe("createBackup", () => {
  it("refuses to write inside the app folder", async () => {
    expect(() => assertOutsideApp(join(import.meta.dirname, "../../.."))).toThrow(/never written inside/);
    await expect(createBackup({ keep: 1, backupsDir: join(import.meta.dirname, "backups") })).rejects.toThrow(/never written inside/);
    expect(() => assertOutsideApp(root)).not.toThrow();
  });
});

describe("where backups go", () => {
  it("is a volume of the worker, outside the app folder, and never in the image", () => {
    const repo = join(import.meta.dirname, "../../..");
    const compose = readFileSync(join(repo, "docker-compose.yml"), "utf8");
    expect(compose).toContain(`- myarc-backups:${BACKUPS_DIR}\n`);
    expect(compose).toMatch(/^volumes:[\s\S]*^ {2}myarc-backups:$/m);
    expect(() => assertOutsideApp(BACKUPS_DIR)).not.toThrow();
    expect(readFileSync(join(repo, ".dockerignore"), "utf8").split("\n")).toContain("backups");
    expect(readFileSync(join(repo, "Dockerfile"), "utf8")).not.toMatch(/^COPY .*backups/m);
  });
});

describe("scheduleBackups", () => {
  it("schedules backup.create from the club's backup.schedule and time zone", async () => {
    const clubId = await sampleClub();
    await setSetting(clubId, "backup.schedule", "15 4 * * 1");
    await setSetting(clubId, "club.timeZone", "America/Phoenix");
    expect(await scheduleBackups(clubId)).toBe(true);
    expect(scheduleJob).toHaveBeenCalledWith(clubId, "backup.create", "15 4 * * 1", {}, "America/Phoenix");
  });
});

describe("backup settings", () => {
  it("takes a five-field cron schedule and a retention count of 1 to 365", () => {
    const { "backup.schedule": schedule, "backup.keep": keep } = settingRegistry;
    expect(schedule.schema.safeParse("30 2 * * 0").success).toBe(true);
    expect(schedule.schema.safeParse("0 3 * * MON-FRI").success).toBe(true);
    expect(schedule.schema.safeParse("every night").success).toBe(false);
    expect(schedule.schema.safeParse("a b c d e").success).toBe(false);
    expect(keep.schema.safeParse(0).success).toBe(false);
    expect(keep.schema.safeParse(30).success).toBe(true);
  });
});

describe.runIf(toolsReady)("backupForClub", () => {
  it("keeps as many backups as the club's backup.keep setting", async () => {
    const clubId = await sampleClub();
    await setSetting(clubId, "backup.keep", 2);
    const backupsDir = mkdtempSync(join(root, "keep-"));
    writeFileSync(join(backupsDir, "sample-key"), "c2FtcGxl");
    // The setting is read from the shared database, but pg_dump reads a database of its own:
    // other test files drop schemas in the shared one while it runs, and that can deadlock (#108).
    const scratch = await createScratchDatabase();
    try {
      const options = { backupsDir, uploadsDir: join(root, "no-uploads"), keyPath: join(backupsDir, "sample-key"), databaseUrl: scratch.url };
      for (const day of [1, 2, 3]) await backupForClub(clubId, { ...options, now: new Date(Date.UTC(2026, 11, day, 3)) });
    } finally {
      await scratch.drop();
    }
    expect(readdirSync(backupsDir).sort()).toEqual(["myarc-backup-20261202T030000Z.tar.gz", "myarc-backup-20261203T030000Z.tar.gz", "sample-key"]);
  }, 60_000);
});

describe.runIf(toolsReady)("backup and restore round trip", () => {
  const suffix = randomUUID().slice(0, 8);
  const dbUrl = (name: string) => Object.assign(new URL(adminUrl), { pathname: `/${name}` }).toString();
  const source = dbUrl(`myarc_backup_src_${suffix}`);
  const target = dbUrl(`myarc_backup_dst_${suffix}`);
  afterAll(() => {
    for (const url of [source, target]) psql(adminUrl, `drop database if exists ${new URL(url).pathname.slice(1)} with (force)`);
  });

  function snapshot(url: string) {
    const tables = psql(url, "select table_schema || '.' || table_name from information_schema.tables where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE' order by 1").split("\n");
    const counts = Object.fromEntries(tables.map((t) => [t, Number(psql(url, `select count(*) from ${t}`))]));
    const clubs = psql(url, "select json_agg(c order by id) from (select id, name, created_at from club) c");
    const settings = psql(url, "select json_agg(s order by club_id, key) from (select club_id, key, value, is_secret from setting) s");
    return { counts, clubs, settings };
  }

  it("restores a backup into an empty database with the same rows, uploads and master key", async () => {
    psql(adminUrl, `create database ${new URL(source).pathname.slice(1)}`);
    psql(adminUrl, `create database ${new URL(target).pathname.slice(1)}`);
    await migrate({ connectionString: source });
    const [a, b] = [randomUUID(), randomUUID()];
    psql(source, `insert into club (id, name) values ('${a}', 'Sample Radio Club'), ('${b}', 'N0CALL Club');
      insert into setting (club_id, key, value) values ('${a}', 'club.timeZone', '"America/Phoenix"'), ('${b}', 'backup.keep', '7')`);

    const dir = (name: string) => (mkdirSync(join(root, name), { recursive: true }), join(root, name));
    writeFileSync(join(dir("uploads"), "logo.png"), "sample upload");
    writeFileSync(join(dir("secrets"), "master-key"), "c2FtcGxlIG1hc3RlciBrZXkgZm9yIHRlc3RzIG9ubHk=");
    const file = await createBackup({ keep: 3, backupsDir: dir("backups"), uploadsDir: join(root, "uploads"), keyPath: join(root, "secrets/master-key"), databaseUrl: source });
    expect(file).toMatch(/myarc-backup-\d{8}T\d{6}Z\.tar\.gz$/);
    const listing = spawnSync("tar", ["-tzf", file], { encoding: "utf8" }).stdout;
    expect(listing).toMatch(/database\.dump/);
    expect(listing).toMatch(/master-key/);
    expect(listing).toMatch(/uploads\/logo\.png/);

    writeFileSync(join(dir("fresh-secrets"), "master-key"), "a different key from the fresh install");
    const fresh = { backupsDir: join(root, "backups"), uploadsDir: join(root, "fresh-uploads"), keyPath: join(root, "fresh-secrets/master-key"), databaseUrl: target };
    await restoreBackup(file.split("/").pop()!, fresh);

    expect(snapshot(target)).toEqual(snapshot(source));
    expect(snapshot(target).counts["public.club"]).toBe(2);
    expect(readFileSync(join(root, "fresh-uploads/logo.png"), "utf8")).toBe("sample upload");
    expect(readFileSync(fresh.keyPath, "utf8")).toBe(readFileSync(join(root, "secrets/master-key"), "utf8"));
    expect(statSync(fresh.keyPath).mode & 0o777).toBe(0o400);
    expect(psql(target, "select count(*) from pg_class where relname = 'club' and relforcerowsecurity")).toBe("1");

    writeFileSync(join(root, "fresh-uploads/added.txt"), "added after the restore");
    psql(target, `delete from setting where club_id = '${b}'`);
    // The restored key is read-only (mode 400), so it is replaced rather than written over.
    rmSync(fresh.keyPath);
    writeFileSync(fresh.keyPath, "a key changed after the restore");
    const changed = snapshot(target);
    await expect(restoreBackup(file, fresh)).rejects.toBeInstanceOf(RestoreRefusedError);
    expect(snapshot(target)).toEqual(changed);
    expect(readdirSync(join(root, "fresh-uploads")).sort()).toEqual(["added.txt", "logo.png"]);
    expect(readFileSync(fresh.keyPath, "utf8")).toBe("a key changed after the restore");
    expect(readdirSync(join(root, "fresh-secrets"))).toEqual(["master-key"]);

    // A backup that fails partway through loading (its schema already exists here) rolls back the drop too.
    psql(source, "create schema sample_extra");
    const clash = await createBackup({ keep: 10, backupsDir: join(root, "backups"), uploadsDir: join(root, "uploads"), keyPath: join(root, "secrets/master-key"), databaseUrl: source, now: new Date(Date.UTC(2030, 0, 1)) });
    psql(source, "drop schema sample_extra");
    psql(target, "create schema sample_extra");
    await expect(restoreBackup(clash, { ...fresh, replace: true })).rejects.toThrow(/psql failed/);
    expect(snapshot(target)).toEqual(changed);
    expect(readFileSync(fresh.keyPath, "utf8")).toBe("a key changed after the restore");
    expect(readdirSync(join(root, "fresh-uploads")).sort()).toEqual(["added.txt", "logo.png"]);
    psql(target, "drop schema sample_extra");

    // A backup whose dump is damaged fails and leaves the database, uploads and key as they were.
    const broken = dir("broken");
    for (const name of ["database.dump", "master-key", "README.txt"]) writeFileSync(join(broken, name), "damaged");
    mkdirSync(join(broken, "uploads"));
    spawnSync("tar", ["-czf", join(root, "backups/myarc-backup-20000101T000000Z.tar.gz"), "-C", broken, "."]);
    await expect(restoreBackup("myarc-backup-20000101T000000Z.tar.gz", { ...fresh, replace: true })).rejects.toThrow(/pg_restore failed/);
    expect(snapshot(target)).toEqual(changed);
    expect(readFileSync(fresh.keyPath, "utf8")).toBe("a key changed after the restore");
    expect(readdirSync(join(root, "fresh-secrets"))).toEqual(["master-key"]);

    await restoreBackup(file, { ...fresh, replace: true });
    expect(snapshot(target)).toEqual(snapshot(source));
    expect(readdirSync(join(root, "fresh-uploads"))).toEqual(["logo.png"]);
  }, 60_000);
});
