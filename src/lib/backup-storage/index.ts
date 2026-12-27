// Optional upload of backups to S3-compatible storage (P0-14, docs/specs/backup-upload.md,
// ADR 0024). Server code only. Settings come from the database; the secret key is a secret setting.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSetting } from "../settings/index.ts";

export const BACKUP_UPLOAD_JOB = "backup.upload";
/** Five retries, 5 minutes apart and doubling, at most an hour apart. */
export const BACKUP_UPLOAD_RETRY = { limit: 5, delaySeconds: 300, backoff: true, maxDelaySeconds: 3600 };
export const CONNECTION_TEST_KEY = "myarc-connection-test.txt";

/** The club has no bucket, access key ID or secret key. */
export class BackupStorageNotConfiguredError extends Error {
  override name = "BackupStorageNotConfiguredError";
}

/** The storage service refused or failed an upload. The message holds its answer, never the secret key. */
export class BackupUploadError extends Error {
  override name = "BackupUploadError";
}

interface Storage {
  client: S3Client;
  bucket: string;
  secretKey: string;
}

/** How long to wait for a connection, and for the service while a request is open, by default. */
const CONNECT_TIMEOUT_MS = 10_000;
const UPLOAD_IDLE_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 15_000;

async function storageFor(clubId: string, idleTimeoutMs: number): Promise<Storage> {
  const settings = await getSetting(clubId, "backup.storage");
  const secretKey = await getSetting(clubId, "backup.storageSecretKey");
  if (!settings.bucket || !settings.accessKeyId || !secretKey) {
    throw new BackupStorageNotConfiguredError("Backup storage needs a bucket, an access key ID and a secret key.");
  }
  const client = new S3Client({
    region: settings.region || "us-east-1",
    // A bucket in another region answers with a redirect; follow it rather than fail.
    followRegionRedirects: true,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: secretKey },
    // Amazon S3 when empty; S3-compatible services take path-style addresses.
    ...(settings.endpoint ? { endpoint: settings.endpoint, forcePathStyle: true } : {}),
    // Several S3-compatible services refuse the newer default checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    // Only the club's settings say where uploads go, never the environment or AWS config files.
    ignoreConfiguredEndpointUrls: true,
    useFipsEndpoint: false,
    useDualstackEndpoint: false,
    defaultsMode: "standard",
    // A silent endpoint fails rather than hangs; the socket timeout is idle time, so large archives still go.
    requestHandler: { connectionTimeout: Math.min(CONNECT_TIMEOUT_MS, idleTimeoutMs), socketTimeout: idleTimeoutMs },
    // The job queue retries, so each try shows on the job.
    maxAttempts: 1,
  });
  return { client, bucket: settings.bucket, secretKey };
}

/** The service's message, with the secret key taken out in case it was echoed. */
function detailOf(error: unknown, secretKey: string): string {
  const message = error instanceof Error ? error.message || error.name : String(error);
  return message.split(secretKey).join("[secret key]");
}

/** Uploads the archive at `path` under its file name. Returns the object key. */
export async function uploadBackup(clubId: string, path: string): Promise<string> {
  const { client, bucket, secretKey } = await storageFor(clubId, UPLOAD_IDLE_TIMEOUT_MS);
  const key = basename(path);
  const { size } = await stat(path);
  try {
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: createReadStream(path), ContentLength: size, ContentType: "application/gzip" }),
    );
  } catch (error) {
    throw new BackupUploadError(`Uploading ${key} to bucket ${bucket} failed: ${detailOf(error, secretKey)}`);
  } finally {
    client.destroy();
  }
  return key;
}

export type ConnectionTestResult =
  | { ok: true }
  | { ok: false; reason: (typeof CONNECTION_FAILURE_REASONS)[number]; detail: string };

/** Every reason a connection test can fail; the screen has a sentence for each. */
export const CONNECTION_FAILURE_REASONS = ["notConfigured", "unreachable", "refused", "noBucket", "failed"] as const;

const REFUSED = new Set(["AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "Forbidden"]);

function reasonFor(error: unknown): Exclude<ConnectionTestResult, { ok: true }>["reason"] {
  const { name, $metadata } = (error ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;
  if (status === undefined) return "unreachable";
  if (name === "NoSuchBucket") return "noBucket";
  if (status === 403 || (name && REFUSED.has(name))) return "refused";
  return "failed";
}

/** Writes a small test object with the club's saved settings, for the "Test connection" button. */
export async function testBackupStorage(clubId: string, options: { timeoutMs?: number } = {}): Promise<ConnectionTestResult> {
  let storage: Storage;
  try {
    storage = await storageFor(clubId, options.timeoutMs ?? TEST_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof BackupStorageNotConfiguredError) return { ok: false, reason: "notConfigured", detail: error.message };
    throw error;
  }
  const { client, bucket, secretKey } = storage;
  try {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: CONNECTION_TEST_KEY, Body: "MyARC connection test\n", ContentType: "text/plain" }));
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: reasonFor(error), detail: detailOf(error, secretKey) };
  } finally {
    client.destroy();
  }
}
