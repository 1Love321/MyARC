// docker compose run --rm worker restore <file> [--replace] (P0-14, docs/operations/backup.md).
// Replaces the database, the uploads folder and the master key with a backup's. A bare file
// name is looked up in the backups volume. It refuses a database that holds clubs unless
// --replace is given.
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { assertReadsEveryClub, backupDatabaseUrl, countClubs } from "../db/backup.ts";
import { migrate } from "../db/migrate.ts";
import { env } from "../lib/env.ts";
import { BACKUPS_DIR, DEFAULT_KEY_PATH, UPLOADS_DIR, run } from "./jobs/backup.ts";

export interface RestoreOptions {
  replace?: boolean;
  backupsDir?: string;
  uploadsDir?: string;
  keyPath?: string;
  databaseUrl?: string;
}

/** The database already holds clubs and --replace was not given; nothing was changed. */
export class RestoreRefusedError extends Error {}

export async function restoreBackup(file: string, options: RestoreOptions = {}): Promise<void> {
  const backupsDir = options.backupsDir ?? BACKUPS_DIR;
  const uploadsDir = options.uploadsDir ?? UPLOADS_DIR;
  const keyPath = options.keyPath ?? env.keyPath ?? DEFAULT_KEY_PATH;
  const url = options.databaseUrl ?? backupDatabaseUrl();
  const archive = basename(file) === file ? join(backupsDir, file) : resolve(file);
  await stat(archive);

  // Row-level security would hide clubs from the check below and block the restore.
  await assertReadsEveryClub(url);
  const clubs = await countClubs(url);
  if (clubs > 0 && !options.replace) {
    throw new RestoreRefusedError(`The database already holds ${clubs} club(s). Add --replace to overwrite them with the backup.`);
  }

  await mkdir(backupsDir, { recursive: true });
  const work = await mkdtemp(join(backupsDir, ".restore-"));
  let tmpKey: string | undefined;
  try {
    await run("tar", ["-xzf", archive, "-C", work]);
    const key = await readFile(join(work, "master-key"));
    // The new key is written next to the old one first, so a key that can't be written stops the restore early.
    tmpKey = join(dirname(keyPath), `.master-key.${randomUUID()}`);
    await writeFile(tmpKey, key, { mode: 0o400 });
    await chmod(tmpKey, 0o400);

    // The old schemas are dropped in the same transaction that loads the backup, so a failed
    // restore leaves the database as it was. Owners and grants come from this install:
    // migrate() grants the app role and forces row-level security again, and applies any
    // migration newer than the backup.
    const script = join(work, "restore.sql");
    await run("pg_restore", ["--no-owner", "--no-privileges", `--file=${script}`, join(work, "database.dump")]);
    await run("psql", ["--single-transaction", "--quiet", "--no-psqlrc", "--no-password", "--set=ON_ERROR_STOP=1", `--dbname=${url}`,
      "--command=drop schema if exists public, drizzle, pgboss cascade; create schema public", `--file=${script}`]);
    // The database now holds the backup's secrets, so its key goes in straight away.
    await rename(tmpKey, keyPath);
    tmpKey = undefined;
    await migrate({ connectionString: url });

    // Uploads are copied beside the old ones first, then swapped in.
    await mkdir(uploadsDir, { recursive: true });
    const staged = join(uploadsDir, `.restore-${randomUUID()}`);
    await cp(join(work, "uploads"), staged, { recursive: true });
    for (const name of await readdir(uploadsDir)) {
      if (join(uploadsDir, name) !== staged) await rm(join(uploadsDir, name), { recursive: true, force: true });
    }
    for (const name of await readdir(staged)) await rename(join(staged, name), join(uploadsDir, name));
    await rm(staged, { recursive: true });
  } finally {
    await rm(work, { recursive: true, force: true });
    if (tmpKey) await rm(tmpKey, { force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    console.error("Usage: docker compose run --rm worker restore <backup file> [--replace]");
    process.exitCode = 2;
  } else {
    try {
      await restoreBackup(file, { replace: args.includes("--replace") });
      console.log(`Restored ${file}. Start MyARC again with: docker compose up -d`);
    } catch (error) {
      console.error(`Restore failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
