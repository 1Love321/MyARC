// Reads entries out of a zip file without loading it into memory (PKWARE APPNOTE 4.3, with
// zip64): the central directory is read from the end of the file, and each entry is streamed
// from disk through zlib. Every entry's CRC-32 and size are checked as it is read.
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { crc32, createInflateRaw } from "node:zlib";

/** The file is not a complete zip, or an entry did not unpack completely. */
export class ZipError extends Error {
  override name = "ZipError";
}

export interface ZipEntryInfo {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const MAX32 = 0xffffffff;

async function readAt(path: string, position: number, length: number): Promise<Buffer> {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, position);
    if (bytesRead < length) throw new ZipError("The zip file is cut short");
    return buffer;
  } finally {
    await file.close();
  }
}

/** The entries in the zip's central directory. */
export async function readZipEntries(path: string): Promise<ZipEntryInfo[]> {
  const file = await open(path, "r");
  const { size } = await file.stat().finally(() => file.close());
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await readAt(path, size - tailLength, tailLength);
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > tail.length) throw new ZipError("The zip file has no end of central directory: it is cut short or not a zip");
  let count = tail.readUInt16LE(end + 10);
  let dirSize = tail.readUInt32LE(end + 12);
  let dirOffset = tail.readUInt32LE(end + 16);
  if (count === 0xffff || dirSize === MAX32 || dirOffset === MAX32) {
    const locator = end - 20;
    if (locator < 0 || tail.readUInt32LE(locator) !== 0x07064b50) throw new ZipError("The zip64 locator is missing");
    const end64 = await readAt(path, Number(tail.readBigUInt64LE(locator + 8)), 56);
    if (end64.readUInt32LE(0) !== 0x06064b50) throw new ZipError("The zip64 end of central directory is missing");
    count = Number(end64.readBigUInt64LE(32));
    dirSize = Number(end64.readBigUInt64LE(40));
    dirOffset = Number(end64.readBigUInt64LE(48));
  }
  if (dirOffset + dirSize > size) throw new ZipError("The zip file is cut short");
  const dir = await readAt(path, dirOffset, dirSize);
  const entries: ZipEntryInfo[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw new ZipError("The zip's central directory is damaged");
    const nameLength = dir.readUInt16LE(at + 28);
    const extraLength = dir.readUInt16LE(at + 30);
    const entry: ZipEntryInfo = {
      name: dir.toString("utf8", at + 46, at + 46 + nameLength),
      method: dir.readUInt16LE(at + 10),
      crc: dir.readUInt32LE(at + 16),
      compressedSize: dir.readUInt32LE(at + 20),
      size: dir.readUInt32LE(at + 24),
      localOffset: dir.readUInt32LE(at + 42),
    };
    // A zip64 extra field holds, in order, each of these that is 0xffffffff above.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = dir.readUInt16LE(extra);
      const length = dir.readUInt16LE(extra + 2);
      if (id === 0x0001) {
        let field = extra + 4;
        for (const key of ["size", "compressedSize", "localOffset"] as const) {
          if (entry[key] === MAX32) {
            entry[key] = Number(dir.readBigUInt64LE(field));
            field += 8;
          }
        }
      }
      extra += 4 + length;
    }
    entries.push(entry);
    at = extraEnd + dir.readUInt16LE(at + 32);
  }
  return entries;
}

/** The entry's unpacked bytes, chunk by chunk. Throws a ZipError after the last chunk if they don't match its CRC-32 and size. */
export async function* zipEntryChunks(path: string, entry: ZipEntryInfo): AsyncGenerator<Buffer> {
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`${entry.name} uses a compression method other than deflate`);
  const local = await readAt(path, entry.localOffset, 30);
  if (local.readUInt32LE(0) !== 0x04034b50) throw new ZipError(`${entry.name} has no local header`);
  const start = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const source = createReadStream(path, { start, end: start + entry.compressedSize - 1 });
  const body = entry.method === 8 ? source.pipe(createInflateRaw()) : source;
  source.on("error", (error) => body.destroy(error));
  let crc = 0;
  let size = 0;
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield chunk;
    }
  } catch (error) {
    throw new ZipError(`${entry.name} did not unpack: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    source.destroy();
    body.destroy();
  }
  if (size !== entry.size || crc !== entry.crc) throw new ZipError(`${entry.name} did not unpack completely: its size or CRC-32 does not match`);
}
