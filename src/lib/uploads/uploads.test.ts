import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { club, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { readUpload, saveUpload, UploadError } from ".";

// Sample images only: a 1 by 1 PNG, and the first bytes of JPEG and WebP files.
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f0b1d80000000049454e44ae426082", "hex");
const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);

const clubA = randomUUID();
const clubB = randomUUID();
const root = mkdtempSync(join(tmpdir(), "myarc-uploads-"));
const dirA = join(root, "a");
const dirB = join(root, "b");

const save = (clubId: string, bytes: Buffer, type: string) => withClub(clubId, (tx) => saveUpload(tx, clubId, "logo", bytes, type));
const read = (clubId: string, name: string) => withClub(clubId, (tx) => readUpload(tx, clubId, name));

beforeAll(async () => {
  const keyPath = join(root, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const [id, dir] of [[clubA, dirA], [clubB, dirB]] as const) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
    await setSetting(id, "uploads.path", dir);
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.MYARC_KEY_PATH;
});

describe("saveUpload and readUpload", () => {
  it("writes the file in the club's folder under uploads.path and reads it back", async () => {
    for (const [bytes, type, ext] of [[PNG, "image/png", "png"], [JPEG, "image/jpeg", "jpg"], [WEBP, "image/webp", "webp"]] as const) {
      const name = await save(clubA, bytes, type);
      expect(name).toMatch(new RegExp(`^${clubA}/logo-[0-9a-f-]{36}\\.${ext}$`));
      expect(existsSync(join(dirA, name))).toBe(true);
      expect(await read(clubA, name)).toEqual(bytes);
    }
  });

  it("gives each upload a new name", async () => {
    expect(await save(clubA, PNG, "image/png")).not.toBe(await save(clubA, PNG, "image/png"));
  });

  it("refuses an empty file, another type, bytes that don't match the type and a file over 256 KB, writing nothing", async () => {
    const before = readdirSync(join(dirA, clubA)).length;
    const cases: [Buffer, string, string][] = [
      [Buffer.alloc(0), "image/png", "empty"],
      [PNG, "image/svg+xml", "type"],
      [PNG, "image/jpeg", "type"],
      [Buffer.from("<svg/>"), "image/png", "type"],
      [Buffer.concat([PNG, Buffer.alloc(256 * 1024)]), "image/png", "tooBig"],
    ];
    for (const [bytes, type, code] of cases) {
      const error = await save(clubA, bytes, type).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UploadError);
      expect((error as UploadError).code).toBe(code);
    }
    expect(readdirSync(join(dirA, clubA))).toHaveLength(before);
  });

  it("reads nothing for a missing file, another club's file or a name it doesn't make", async () => {
    const name = await save(clubA, PNG, "image/png");
    expect(await read(clubA, `${clubA}/logo-${randomUUID()}.png`)).toBeNull();
    expect(await read(clubB, name)).toBeNull();
    for (const bad of ["../a/" + name, `${clubA}/../${name}`, "/etc/passwd", `${clubA}/logo.png`, ""]) {
      expect(await read(clubA, bad)).toBeNull();
    }
  });
});
