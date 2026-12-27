// Backup upload (docs/specs/backup-upload.md). The S3 client talks to a local HTTP server that
// stands in for the storage service; no real bucket is used. Sample data only.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { createServer as createTcpServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auditEntry, club, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { settingRegistry } from "@/lib/settings/registry";
import { handlers } from "@/worker/handlers";
import {
  BACKUP_UPLOAD_JOB,
  BACKUP_UPLOAD_RETRY,
  BackupUploadError,
  CONNECTION_TEST_KEY,
  testBackupStorage,
} from "../../lib/backup-storage/index.ts";
import { enqueue, type JobContext } from "../../lib/jobs/index.ts";
import { backupDatabaseUrl } from "../../db/backup.ts";
import { createScratchDatabase } from "../../db/scratch-database.ts";
import { createBackupHandler } from "./backup.ts";
import { createBackupUploadHandler, queueBackupUpload, type BackupUploadPayload } from "./backup-upload.ts";

vi.mock("../../lib/jobs/index.ts", async (original) => ({ ...(await original<object>()), enqueue: vi.fn(async () => "job-sample-1") }));

const ACCESS_KEY_ID = "AKIASAMPLEN0CALL";
const SECRET_KEY = "sample-secret-key-N0CALL";
const BUCKET = "sample-backups";
const ARCHIVE_NAME = "myarc-backup-20261227T030000Z.tar.gz";

// The stand-in storage service: path-style PUT /<bucket>/<key>, answering as S3 does.
const stored = new Map<string, { body: Buffer; headers: IncomingHttpHeaders }>();
let failNext: { status: number; code: string; message: string } | null = null;
let requests = 0;
const server = createServer((req, res) => {
  requests++;
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const error = (status: number, code: string, message: string) => {
      res.writeHead(status, { "content-type": "application/xml" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`);
    };
    const [, bucket, ...key] = new URL(req.url ?? "/", "http://localhost").pathname.split("/");
    if (failNext) {
      const { status, code, message } = failNext;
      failNext = null;
      return error(status, code, message);
    }
    if (!req.headers.authorization?.includes(`Credential=${ACCESS_KEY_ID}/`)) {
      return error(403, "InvalidAccessKeyId", "The access key ID you provided does not exist in our records.");
    }
    if (bucket !== BUCKET) return error(404, "NoSuchBucket", "The specified bucket does not exist");
    if (req.method !== "PUT") return error(405, "MethodNotAllowed", "Only PUT is supported here");
    stored.set(key.join("/"), { body: Buffer.concat(chunks), headers: req.headers });
    res.writeHead(200, { etag: '"sample-etag"' });
    res.end();
  });
});

const dir = mkdtempSync(join(tmpdir(), "myarc-backup-upload-"));
const backupsDir = join(dir, "backups");
let endpoint = "";
const clubId = randomUUID();

async function configure(overrides: Partial<{ enabled: boolean; endpoint: string; bucket: string; accessKeyId: string }> = {}, secret = SECRET_KEY) {
  await setSetting(clubId, "backup.storage", { enabled: true, endpoint, region: "", bucket: BUCKET, accessKeyId: ACCESS_KEY_ID, ...overrides });
  await setSetting(clubId, "backup.storageSecretKey", secret);
}

function runUpload(file: string) {
  const handler = createBackupUploadHandler({ backupsDir });
  return handler({ id: "job-sample-1", name: BACKUP_UPLOAD_JOB, clubId, payload: { file }, attempt: 1 } as JobContext<BackupUploadPayload>);
}

beforeAll(async () => {
  writeFileSync(join(dir, "master"), generateMasterKey());
  process.env.MYARC_KEY_PATH = join(dir, "master");
  await migrate();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mkdirSync(backupsDir);
  writeFileSync(join(backupsDir, ARCHIVE_NAME), "sample archive bytes");
});

beforeEach(() => {
  stored.clear();
  failNext = null;
  requests = 0;
  vi.mocked(enqueue).mockClear();
});

afterAll(async () => {
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  await new Promise((done) => server.close(done));
  delete process.env.MYARC_KEY_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("backup storage settings", () => {
  it("are off and empty by default, with the secret key a secret setting", () => {
    expect(settingRegistry["backup.storage"].default).toEqual({ enabled: false, endpoint: "", region: "", bucket: "", accessKeyId: "" });
    expect(settingRegistry["backup.storage"].secret).toBe(false);
    expect(settingRegistry["backup.storageSecretKey"]).toMatchObject({ default: "", secret: true });
  });

  it("take an empty endpoint or an http or https URL", () => {
    const valid = (value: string) => settingRegistry["backup.storage"].schema.safeParse({ ...settingRegistry["backup.storage"].default, endpoint: value }).success;
    expect(valid("")).toBe(true);
    expect(valid("https://s3.us-west-004.backblazeb2.example.org")).toBe(true);
    expect(valid("http://minio.example.org:9000")).toBe(true);
    expect(valid("ftp://example.org")).toBe(false);
    expect(valid("not a url")).toBe(false);
    expect(valid("https://user:password@s3.example.org")).toBe(false);
  });

  it("store the secret key encrypted and keep it out of the audit log", async () => {
    await configure();
    const rows = await withClub(clubId, (tx) =>
      tx.select().from(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, "backup.storageSecretKey"))),
    );
    expect(rows[0]?.isSecret).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(SECRET_KEY);
    const audit = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(eq(auditEntry.clubId, clubId)));
    expect(JSON.stringify(audit)).not.toContain(SECRET_KEY);
  });
});

describe("queueBackupUpload", () => {
  it("queues one backup.upload job with the archive's file name when upload is on", async () => {
    await configure();
    expect(await queueBackupUpload(clubId, join(backupsDir, ARCHIVE_NAME))).toBe("job-sample-1");
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(clubId, BACKUP_UPLOAD_JOB, { file: ARCHIVE_NAME }, { retry: BACKUP_UPLOAD_RETRY });
  });

  it("queues nothing when upload is off", async () => {
    await configure({ enabled: false });
    expect(await queueBackupUpload(clubId, join(backupsDir, ARCHIVE_NAME))).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("the backup.upload job", () => {
  it("is registered in the worker with 5 retries, 5 minutes apart and doubling", () => {
    const entry = handlers.find((h) => h.name === BACKUP_UPLOAD_JOB);
    expect(entry?.retry).toEqual({ limit: 5, delaySeconds: 300, backoff: true, maxDelaySeconds: 3600 });
  });

  it("puts the archive in the bucket under its file name", async () => {
    await configure();
    await runUpload(ARCHIVE_NAME);
    const object = stored.get(ARCHIVE_NAME);
    expect(object?.body.toString()).toBe(readFileSync(join(backupsDir, ARCHIVE_NAME), "utf8"));
    expect(object?.headers["content-type"]).toBe("application/gzip");
    expect(object?.headers.authorization).not.toContain(SECRET_KEY);
  });

  it("fails with the service's answer and the bucket, never the secret key, so the queue retries", async () => {
    await configure();
    failNext = { status: 503, code: "SlowDown", message: `Please reduce your request rate ${SECRET_KEY}` };
    const error = await runUpload(ARCHIVE_NAME).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupUploadError);
    expect((error as Error).message).toContain(BUCKET);
    expect((error as Error).message).toContain("Please reduce your request rate");
    expect((error as Error).message).not.toContain(SECRET_KEY);
    expect(requests).toBe(1);
    // The retry succeeds once the service answers again.
    await runUpload(ARCHIVE_NAME);
    expect(stored.has(ARCHIVE_NAME)).toBe(true);
  });

  it("fails without contacting the service for a name that is not an archive or an archive that is gone", async () => {
    await configure();
    await expect(runUpload("../master")).rejects.toThrow(/Not a backup archive name/);
    await expect(runUpload("myarc-backup-20200101T000000Z.tar.gz")).rejects.toThrow(/no longer in the backups volume/);
    expect(requests).toBe(0);
  });
});

describe("testBackupStorage", () => {
  it("reports success after writing the test object", async () => {
    await configure();
    expect(await testBackupStorage(clubId)).toEqual({ ok: true });
    expect(stored.has(CONNECTION_TEST_KEY)).toBe(true);
  });

  it("reports notConfigured without contacting the service when a value is missing", async () => {
    await configure({}, "");
    expect(await testBackupStorage(clubId)).toMatchObject({ ok: false, reason: "notConfigured" });
    await configure({ bucket: "" });
    expect(await testBackupStorage(clubId)).toMatchObject({ ok: false, reason: "notConfigured" });
    await configure({ accessKeyId: "" });
    expect(await testBackupStorage(clubId)).toMatchObject({ ok: false, reason: "notConfigured" });
    expect(requests).toBe(0);
  });

  it("reports refused keys, a missing bucket, other answers and an unreachable endpoint", async () => {
    await configure({ accessKeyId: "AKIAWRONGN0CALL" });
    expect(await testBackupStorage(clubId)).toEqual({
      ok: false,
      reason: "refused",
      detail: "The access key ID you provided does not exist in our records.",
    });
    await configure({ bucket: "missing-bucket" });
    expect(await testBackupStorage(clubId)).toMatchObject({ ok: false, reason: "noBucket" });
    await configure();
    failNext = { status: 500, code: "InternalError", message: "We encountered an internal error" };
    expect(await testBackupStorage(clubId)).toMatchObject({ ok: false, reason: "failed", detail: "We encountered an internal error" });
    await configure({ endpoint: "http://127.0.0.1:9" });
    const unreachable = await testBackupStorage(clubId);
    expect(unreachable).toMatchObject({ ok: false, reason: "unreachable" });
    expect(JSON.stringify(unreachable)).not.toContain(SECRET_KEY);
  });
});

describe("testBackupStorage against an endpoint that never answers", () => {
  it("reports unreachable after the timeout instead of hanging", async () => {
    const sockets: Socket[] = [];
    const silent = createTcpServer((socket) => sockets.push(socket));
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    try {
      await configure({ endpoint: `http://127.0.0.1:${(silent.address() as AddressInfo).port}` });
      expect(await testBackupStorage(clubId, { timeoutMs: 300 })).toMatchObject({ ok: false, reason: "unreachable" });
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => silent.close(done));
    }
  });
});

// The backup.create handler queues the upload only after a backup is written.
const backupUrl = backupDatabaseUrl();
const psqlOut = (query: string) => spawnSync("psql", [backupUrl, "-Atc", query], { encoding: "utf8" }).stdout?.trim() ?? "";
const pgDumpMajor = Number(/(\d+)/.exec(spawnSync("pg_dump", ["--version"], { encoding: "utf8" }).stdout ?? "")?.[1] ?? 0);
const canBackUp =
  psqlOut("select rolsuper or rolbypassrls from pg_roles where rolname = current_user") === "t" &&
  psqlOut("select rolsuper or rolcreatedb from pg_roles where rolname = current_user") === "t" &&
  pgDumpMajor >= Math.floor(Number(psqlOut("show server_version_num") || Infinity) / 10000);

describe("the backup.create handler", () => {
  const job = { id: "job-sample-2", name: "backup.create", clubId, payload: {}, attempt: 1 } as JobContext<unknown>;

  it("queues no upload when the backup fails", async () => {
    await configure();
    const inApp = createBackupHandler({ backupsDir: join(process.cwd(), "backups-sample") });
    await expect(inApp(job)).rejects.toThrow(/never written inside the app folder/);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it.runIf(canBackUp)("queues an upload of the new archive when upload is on", async () => {
    await configure();
    const out = mkdtempSync(join(dir, "create-"));
    // pg_dump reads a database of its own, never the shared one other test files change (#108).
    const scratch = await createScratchDatabase();
    try {
      await createBackupHandler({ backupsDir: out, uploadsDir: join(dir, "no-uploads"), keyPath: join(dir, "master"), databaseUrl: scratch.url })(job);
    } finally {
      await scratch.drop();
    }
    const [, , payload] = vi.mocked(enqueue).mock.calls[0] ?? [];
    expect(payload).toEqual({ file: expect.stringMatching(/^myarc-backup-\d{8}T\d{6}Z\.tar\.gz$/) });
  });
});
