// Backups (docs/specs/backups.md). Tests that run pg_dump need it at least as new as the
// server, so where it is older they are skipped here and docker/check-volumes.sh proves
// the backup in CI's docker job.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { club, withClub } from "@/db";
import { scheduleJob } from "../../lib/jobs/index.ts";
import { setSetting } from "../../lib/settings/index.ts";
import { backupDatabaseUrl } from "../../db/backup.ts";
import { settingRegistry } from "../../lib/settings/registry.ts";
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
const toolsReady = major("pg_dump", ["--version"]) >= serverMajor;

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
    const options = { backupsDir, uploadsDir: join(root, "no-uploads"), keyPath: join(backupsDir, "sample-key"), databaseUrl: adminUrl };
    for (const day of [1, 2, 3]) await backupForClub(clubId, { ...options, now: new Date(Date.UTC(2026, 11, day, 3)) });
    expect(readdirSync(backupsDir).sort()).toEqual(["myarc-backup-20261202T030000Z.tar.gz", "myarc-backup-20261203T030000Z.tar.gz", "sample-key"]);
  }, 60_000);
});
