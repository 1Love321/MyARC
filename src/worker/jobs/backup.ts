// Scheduled backups (P0-14, docs/operations/backup.md). Each backup is one archive in the
// backups volume holding a pg_dump custom-format dump of the whole database, the uploads
// folder and the master key. `docker compose run --rm worker backup` writes one now.
import { spawn } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { assertReadsEveryClub, backupDatabaseUrl } from "../../db/backup.ts";
import { closeDb, listClubIds } from "../../db/operator.ts";
import { env } from "../../lib/env.ts";
import { scheduleJob, stopJobs, type JobHandler } from "../../lib/jobs/index.ts";
import { getSetting } from "../../lib/settings/index.ts";
import { settingRegistry } from "../../lib/settings/registry.ts";
import { queueBackupUpload } from "./backup-upload.ts";

/** Volumes in the image (Dockerfile, docker-compose.yml), never inside the app folder. */
export const BACKUPS_DIR = "/var/lib/myarc/backups";
export const UPLOADS_DIR = "/var/lib/myarc/uploads";
export const DEFAULT_KEY_PATH = "/run/myarc-secrets/master-key";
export const BACKUP_JOB = "backup.create";
const APP_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const ARCHIVE = /^myarc-backup-\d{8}T\d{6}Z\.tar\.gz$/;

const NOTE = `MyARC backup
database.dump  the whole database (pg_dump custom format)
uploads/       uploaded files
master-key     the master key that decrypts the secrets stored in the database

This archive holds the master key: keep it as safe as the key itself.
Restore it with: docker compose run --rm worker restore <this file>
See docs/operations/backup.md.
`;

export interface BackupOptions {
  keep: number;
  backupsDir?: string;
  uploadsDir?: string;
  keyPath?: string;
  databaseUrl?: string;
  now?: Date;
}

/** Runs a command; on failure the error carries its stderr but never its arguments (they hold the database URL). */
export function run(command: string, args: string[]): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
    child.on("error", fail);
    child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`${command} failed (exit ${code}): ${stderr.trim()}`))));
  });
}

/** Throws if `dir` is the app folder (the repository, or /app in the image) or inside it. */
export function assertOutsideApp(dir: string): void {
  const rel = relative(APP_ROOT, resolve(dir));
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    throw new Error(`Backups are never written inside the app folder: ${dir}`);
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

/** Writes one archive and removes the oldest beyond `keep`. Returns the archive's path. */
export async function createBackup(options: BackupOptions): Promise<string> {
  const backupsDir = resolve(options.backupsDir ?? BACKUPS_DIR);
  const uploadsDir = options.uploadsDir ?? UPLOADS_DIR;
  assertOutsideApp(backupsDir);
  const url = options.databaseUrl ?? backupDatabaseUrl();
  await assertReadsEveryClub(url);
  await mkdir(backupsDir, { recursive: true });
  const stamp = (options.now ?? new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const name = `myarc-backup-${stamp}.tar.gz`;
  const work = await mkdtemp(join(backupsDir, ".work-"));
  try {
    await run("pg_dump", ["--format=custom", "--no-password", `--file=${join(work, "database.dump")}`, `--dbname=${url}`]);
    await mkdir(join(work, "uploads"));
    if (await exists(uploadsDir)) await cp(uploadsDir, join(work, "uploads"), { recursive: true });
    await copyFile(options.keyPath ?? env.keyPath ?? DEFAULT_KEY_PATH, join(work, "master-key"));
    await writeFile(join(work, "README.txt"), NOTE);
    const partial = join(work, name);
    await run("tar", ["-czf", partial, "-C", work, "README.txt", "database.dump", "master-key", "uploads"]);
    await rename(partial, join(backupsDir, name));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  await pruneBackups(backupsDir, options.keep);
  return join(backupsDir, name);
}

/** Removes the oldest backup archives so `keep` remain; other files are left alone. Returns the removed names. */
export async function pruneBackups(dir: string, keep: number): Promise<string[]> {
  const archives = (await readdir(dir)).filter((name) => ARCHIVE.test(name)).sort();
  const old = archives.slice(0, Math.max(0, archives.length - keep));
  for (const name of old) await rm(join(dir, name));
  return old;
}

/** Writes a backup keeping as many archives as the club's backup.keep setting says. */
export async function backupForClub(clubId: string, options: Omit<BackupOptions, "keep"> = {}): Promise<string> {
  return createBackup({ ...options, keep: await getSetting(clubId, "backup.keep") });
}

/** The scheduled job's handler; it queues an upload when the club has turned it on. `options` is for tests. */
export function createBackupHandler(options: Omit<BackupOptions, "keep"> = {}): JobHandler<unknown> {
  return async ({ clubId }) => {
    const path = await backupForClub(clubId, options);
    console.log(`Backup written: ${path}`);
    if (await queueBackupUpload(clubId, path)) console.log("Backup upload queued.");
  };
}

export const backupJob = createBackupHandler();

/**
 * Schedules backups from the first club's settings; the whole install is backed up once.
 * Returns false, scheduling nothing, while the install has no club.
 */
export async function scheduleBackups(clubId?: string): Promise<boolean> {
  clubId ??= (await listClubIds())[0];
  if (!clubId) return false;
  const cron = await getSetting(clubId, "backup.schedule");
  await scheduleJob(clubId, BACKUP_JOB, cron, {}, await getSetting(clubId, "club.timeZone"));
  return true;
}

if (import.meta.main) {
  try {
    const [clubId] = await listClubIds();
    const path = clubId ? await backupForClub(clubId) : await createBackup({ keep: settingRegistry["backup.keep"].default });
    console.log(`Backup written: ${path}`);
    if (clubId && (await queueBackupUpload(clubId, path))) console.log("Backup upload queued; the worker sends it.");
  } catch (error) {
    console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await stopJobs();
    await closeDb();
  }
}
