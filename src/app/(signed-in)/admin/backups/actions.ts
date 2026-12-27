"use server";
import { withClub } from "@/db";
import { testBackupStorage, type ConnectionTestResult } from "@/lib/backup-storage";
import {
  BackupStorageForbiddenError,
  BackupStorageInputError,
  hasBackupStorageSecretKey,
  saveBackupStorage,
  type BackupStorageField,
} from "@/lib/backup-storage/save";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";

export interface StorageFormValues {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
}

export type SaveState =
  | { status: "idle"; values: StorageFormValues; hasSecretKey: boolean }
  | { status: "saved"; values: StorageFormValues; hasSecretKey: boolean; at: number }
  | { status: "invalid"; field: BackupStorageField; values: StorageFormValues; hasSecretKey: boolean; at: number }
  | { status: "forbidden" | "failed"; values: StorageFormValues; hasSecretKey: boolean; at: number };

/** Saves the storage form; answers in place so a refused save keeps what was typed (never the secret key). */
export async function saveStorage(_previous: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const text = (name: string) => String(form.get(name) ?? "");
  const values: StorageFormValues = {
    enabled: form.get("enabled") === "on",
    endpoint: text("endpoint"),
    region: text("region"),
    bucket: text("bucket"),
    accessKeyId: text("accessKeyId"),
  };
  const secretKey = text("secretKey");
  const at = Date.now();
  // Whether a key is saved is read on the server, never taken from the browser's state.
  const savedKey = () => withClub(clubId, (tx) => hasBackupStorageSecretKey(tx, clubId)).catch(() => false);
  try {
    await withClub(clubId, (tx) => saveBackupStorage(tx, clubId, person.id, { ...values, secretKey }));
    const trimmed = { ...values, endpoint: values.endpoint.trim(), region: values.region.trim(), bucket: values.bucket.trim(), accessKeyId: values.accessKeyId.trim() };
    return { status: "saved", values: trimmed, hasSecretKey: await savedKey(), at };
  } catch (error) {
    if (error instanceof BackupStorageInputError) return { status: "invalid", field: error.field, values, hasSecretKey: await savedKey(), at };
    if (error instanceof BackupStorageForbiddenError) return { status: "forbidden", values, hasSecretKey: await savedKey(), at };
    console.error("Saving backup storage failed:", error instanceof Error ? error.name : "unknown error");
    return { status: "failed", values, hasSecretKey: await savedKey(), at };
  }
}

export type TestState = { status: "idle" } | ({ status: "tested"; at: number } & ConnectionTestResult) | { status: "forbidden"; at: number };

/** Tests the saved settings for the "Test connection" button. */
export async function testStorage(): Promise<TestState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  if (!(await withClub(clubId, (tx) => can(tx, person.id, "admin.settings")))) return { status: "forbidden", at };
  try {
    return { status: "tested", at, ...(await testBackupStorage(clubId)) };
  } catch (error) {
    // Such as saved settings that can't be read; the name only, never a value.
    console.error("Testing backup storage failed:", error instanceof Error ? error.name : "unknown error");
    return { status: "tested", at, ok: false, reason: "failed", detail: "" };
  }
}
