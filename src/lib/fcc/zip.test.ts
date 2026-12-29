// The zip reader for the FCC's file (docs/specs/fcc-license-data.md). fixtures/zip64.zip
// holds the same three files, written by Info-ZIP with zip -fz (zip64 records).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { zip } from "../export/zip.ts";
import { readZipEntries, zipEntryChunks, ZipError } from "./zip.ts";

const fixtures = new URL("./fixtures/", import.meta.url);
const files = ["HD.dat", "EN.dat", "AM.dat"].map((name) => ({ name, data: readFileSync(new URL(name, fixtures)) }));
const root = mkdtempSync(join(tmpdir(), "myarc-fcc-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function writeZip(name: string, entries = files): string {
  const path = join(root, name);
  writeFileSync(path, zip(entries));
  return path;
}

/** A zip whose first entry's CRC-32 (in its local header and the central directory) is wrong. */
function badCrcZip(): string {
  const path = writeZip("bad-crc.zip");
  const bytes = readFileSync(path);
  bytes.writeUInt32LE((bytes.readUInt32LE(14) ^ 1) >>> 0, 14);
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bytes.writeUInt32LE((bytes.readUInt32LE(central + 16) ^ 1) >>> 0, central + 16);
  writeFileSync(path, bytes);
  return path;
}

async function chunksOf(path: string, name: string): Promise<string> {
  const entry = (await readZipEntries(path)).find((e) => e.name === name)!;
  const parts: Buffer[] = [];
  for await (const chunk of zipEntryChunks(path, entry)) parts.push(chunk);
  return Buffer.concat(parts).toString("utf8");
}

describe("the zip reader", () => {
  it("lists entries and streams each one unpacked", async () => {
    const path = writeZip("good.zip");
    expect((await readZipEntries(path)).map((e) => e.name)).toEqual(["HD.dat", "EN.dat", "AM.dat"]);
    expect(await chunksOf(path, "EN.dat")).toBe(files[1]!.data.toString("utf8"));
  });

  it("reads a zip64 file", async () => {
    const path = new URL("zip64.zip", fixtures).pathname;
    expect((await readZipEntries(path)).map((e) => e.name)).toEqual(["HD.dat", "EN.dat", "AM.dat"]);
    expect(await chunksOf(path, "AM.dat")).toBe(files[2]!.data.toString("utf8"));
  });

  it("throws when an entry's bytes don't match its CRC-32", async () => {
    await expect(chunksOf(badCrcZip(), "HD.dat")).rejects.toThrow(/did not unpack completely/);
  });

  it("throws when an entry's packed bytes are damaged", async () => {
    const path = writeZip("damaged.zip");
    const bytes = readFileSync(path);
    bytes.fill(0xff, 40, 70); // inside the first entry's deflated data
    writeFileSync(path, bytes);
    await expect(chunksOf(path, "HD.dat")).rejects.toThrow(ZipError);
  });

  it("throws when the file is cut short", async () => {
    const path = writeZip("short.zip");
    writeFileSync(path, readFileSync(path).subarray(0, 60));
    await expect(readZipEntries(path)).rejects.toThrow(ZipError);
  });
});
