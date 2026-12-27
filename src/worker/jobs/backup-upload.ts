// The backup.upload job (P0-14, docs/specs/backup-upload.md): copies one archive from the
// backups volume to the club's S3-compatible bucket. A successful backup queues it when
// backup.storage.enabled is true.
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { BACKUP_UPLOAD_JOB, BACKUP_UPLOAD_RETRY, uploadBackup } from "../../lib/backup-storage/index.ts";
import { enqueue, type JobHandler } from "../../lib/jobs/index.ts";
import { getSetting } from "../../lib/settings/index.ts";
import { ARCHIVE, BACKUPS_DIR } from "./backup.ts";

export interface BackupUploadPayload {
  /** The archive's file name in the backups volume. */
  file: string;
}

/** Queues an upload of the archive at `path` when the club has turned upload on. Returns the job ID, or null. */
export async function queueBackupUpload(clubId: string, path: string): Promise<string | null> {
  if (!(await getSetting(clubId, "backup.storage")).enabled) return null;
  const payload: BackupUploadPayload = { file: basename(path) };
  return enqueue(clubId, BACKUP_UPLOAD_JOB, payload, { retry: BACKUP_UPLOAD_RETRY });
}

/** The handler; `backupsDir` is for tests. */
export function createBackupUploadHandler(options: { backupsDir?: string } = {}): JobHandler<BackupUploadPayload> {
  return async ({ clubId, payload }) => {
    const file = String(payload?.file ?? "");
    if (!ARCHIVE.test(file)) throw new Error(`Not a backup archive name: ${file.slice(0, 100)}`);
    const path = join(options.backupsDir ?? BACKUPS_DIR, file);
    if (!(await stat(path).then((s) => s.isFile(), () => false))) {
      throw new Error(`The backup ${file} is no longer in the backups volume`);
    }
    const key = await uploadBackup(clubId, path);
    console.log(`Backup uploaded: ${key}`);
  };
}
