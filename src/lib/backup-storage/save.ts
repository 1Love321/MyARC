// Saving the backup storage settings from the admin area (docs/specs/backup-upload.md, part 2).
// Web app only: the worker never imports this file.
import type { ClubTransaction } from "@/db";
import { can } from "@/lib/permissions";
import { readSetting, writeSetting } from "@/lib/settings";
import { settingRegistry } from "@/lib/settings/registry";

export type BackupStorageField = "endpoint" | "region" | "bucket" | "accessKeyId" | "secretKey";

export interface BackupStorageInput {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  /** Empty keeps the saved secret key. */
  secretKey: string;
}

/** The person may not change club settings. */
export class BackupStorageForbiddenError extends Error {
  override name = "BackupStorageForbiddenError";
}

/** A value can't be accepted; `field` says which. Never holds a value. */
export class BackupStorageInputError extends Error {
  override name = "BackupStorageInputError";
  constructor(readonly field: BackupStorageField) {
    super(`The backup storage ${field} is not valid.`);
  }
}

const storageSchema = settingRegistry["backup.storage"].schema;

/**
 * Saves the backup storage settings and, when one is given, the secret key, with their audit
 * entries, in the caller's withClub transaction. Changes nothing when it throws.
 */
export async function saveBackupStorage(tx: ClubTransaction, clubId: string, personId: string, input: BackupStorageInput): Promise<void> {
  if (!(await can(tx, personId, "admin.settings"))) throw new BackupStorageForbiddenError("Changing backup storage needs admin.settings.");
  const settings = {
    enabled: input.enabled,
    endpoint: input.endpoint.trim(),
    region: input.region.trim(),
    bucket: input.bucket.trim(),
    accessKeyId: input.accessKeyId.trim(),
  };
  const parsed = storageSchema.safeParse(settings);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new BackupStorageInputError(typeof field === "string" && field !== "enabled" ? (field as BackupStorageField) : "endpoint");
  }
  const secretKey = input.secretKey.trim();
  if (settings.enabled) {
    if (!settings.bucket) throw new BackupStorageInputError("bucket");
    if (!settings.accessKeyId) throw new BackupStorageInputError("accessKeyId");
    if (!secretKey && !(await readSetting(tx, clubId, "backup.storageSecretKey"))) throw new BackupStorageInputError("secretKey");
  }
  await writeSetting(tx, clubId, "backup.storage", parsed.data, personId);
  if (secretKey) await writeSetting(tx, clubId, "backup.storageSecretKey", secretKey, personId);
}

/** Whether the club has a secret key saved, for the form; the key itself never leaves the server. */
export async function hasBackupStorageSecretKey(tx: ClubTransaction, clubId: string): Promise<boolean> {
  return (await readSetting(tx, clubId, "backup.storageSecretKey")) !== "";
}
