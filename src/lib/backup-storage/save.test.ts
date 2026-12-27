// Saving backup storage from the admin area (docs/specs/backup-upload.md, criteria 8 and 9). Sample data only.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { getSetting } from "@/lib/settings";
import messages from "../../../messages/en-US.json";
import { CONNECTION_FAILURE_REASONS } from ".";
import { BackupStorageForbiddenError, BackupStorageInputError, hasBackupStorageSecretKey, saveBackupStorage, type BackupStorageInput } from "./save";

const clubId = randomUUID();
const admin = randomUUID();
const treasurer = randomUUID();
const dir = mkdtempSync(join(tmpdir(), "myarc-storage-save-"));
const SECRET = "sample-secret-key-N0CALL";
const input: BackupStorageInput = {
  enabled: true,
  endpoint: "https://s3.example.org",
  region: "us-west-2",
  bucket: "sample-backups",
  accessKeyId: "AKIASAMPLEN0CALL",
  secretKey: SECRET,
};

const inClub = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubId, fn);
const save = (personId: string, values: Partial<BackupStorageInput>) => inClub((tx) => saveBackupStorage(tx, clubId, personId, { ...input, ...values }));
const storageRows = () => inClub((tx) => tx.select().from(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, "backup.storage"))));

beforeAll(async () => {
  writeFileSync(join(dir, "master"), generateMasterKey());
  process.env.MYARC_KEY_PATH = join(dir, "master");
  await migrate();
  await inClub(async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Radio Club" });
    await seedDefaultRoles(tx, "system");
    await tx.insert(person).values([
      { id: admin, clubId, name: "Alice N0CALL" },
      { id: treasurer, clubId, name: "Bob N0CALL" },
    ]);
    for (const [personId, key] of [[admin, "administrator"], [treasurer, "treasurer"]] as const) {
      const [found] = await tx.select({ id: role.id }).from(role).where(eq(role.key, key));
      await grantRole(tx, "system", found!.id, { person: personId });
    }
  });
});

afterAll(async () => {
  await inClub((tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("saveBackupStorage", () => {
  it("refuses someone without admin.settings and changes nothing", async () => {
    await expect(save(treasurer, {})).rejects.toBeInstanceOf(BackupStorageForbiddenError);
    expect(await storageRows()).toEqual([]);
  });

  it("refuses an endpoint that is not an http or https URL, naming the field", async () => {
    const error = await save(admin, { endpoint: "ftp://example.org" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupStorageInputError);
    expect((error as BackupStorageInputError).field).toBe("endpoint");
    expect(await storageRows()).toEqual([]);
  });

  it.each(["bucket", "accessKeyId", "secretKey"] as const)("refuses upload turned on with an empty %s", async (field) => {
    const error = await save(admin, { [field]: "  " }).catch((e: unknown) => e);
    expect((error as BackupStorageInputError).field).toBe(field);
    expect(await storageRows()).toEqual([]);
  });

  it("refuses a region over 100 characters, naming the field", async () => {
    const error = await save(admin, { region: "r".repeat(101) }).catch((e: unknown) => e);
    expect((error as BackupStorageInputError).field).toBe("region");
    expect(await storageRows()).toEqual([]);
  });

  it("saves trimmed values and the secret key, auditing both under the person without the key", async () => {
    await save(admin, { bucket: " sample-backups " });
    expect(await getSetting(clubId, "backup.storage")).toEqual({
      enabled: true,
      endpoint: "https://s3.example.org",
      region: "us-west-2",
      bucket: "sample-backups",
      accessKeyId: "AKIASAMPLEN0CALL",
    });
    expect(await getSetting(clubId, "backup.storageSecretKey")).toBe(SECRET);
    expect(await inClub((tx) => hasBackupStorageSecretKey(tx, clubId))).toBe(true);
    const audit = await inClub((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.actor, admin))));
    expect(audit.map((entry) => entry.targetId).sort()).toEqual(["backup.storage", "backup.storageSecretKey"]);
    expect(JSON.stringify(audit)).not.toContain(SECRET);
  });

  it("keeps the saved secret key when the field is left empty", async () => {
    await save(admin, { secretKey: "", region: "auto" });
    expect(await getSetting(clubId, "backup.storageSecretKey")).toBe(SECRET);
    expect((await getSetting(clubId, "backup.storage")).region).toBe("auto");
  });

  it("lets upload be turned off with empty fields", async () => {
    await save(admin, { enabled: false, endpoint: "", bucket: "", accessKeyId: "", secretKey: "" });
    expect((await getSetting(clubId, "backup.storage")).enabled).toBe(false);
  });
});

describe("the screen's text", () => {
  it("has a plain sentence for every connection failure reason and a fix for every field", () => {
    expect(Object.keys(messages.backups.reasons).sort()).toEqual([...CONNECTION_FAILURE_REASONS].sort());
    expect(Object.keys(messages.backups.errors).sort()).toEqual(["accessKeyId", "bucket", "endpoint", "region", "secretKey"]);
  });
});
