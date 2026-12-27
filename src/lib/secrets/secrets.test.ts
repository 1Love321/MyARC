import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  decryptSecret,
  deriveKey,
  encryptSecret,
  generateMasterKey,
  loadMasterKey,
  MasterKeyError,
  SecretDecryptError,
} from ".";

const dir = mkdtempSync(join(tmpdir(), "myarc-key-"));
let n = 0;

function useKeyFile(contents: string): string {
  const path = join(dir, `master-${n++}`);
  writeFileSync(path, contents);
  process.env.MYARC_KEY_PATH = path;
  return path;
}

beforeEach(() => {
  useKeyFile(generateMasterKey());
});

afterAll(() => {
  delete process.env.MYARC_KEY_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("loadMasterKey", () => {
  it("returns the 32 bytes from the key file", () => {
    const key = generateMasterKey();
    useKeyFile(`${key}\n`);
    expect(loadMasterKey().equals(Buffer.from(key, "base64"))).toBe(true);
    expect(loadMasterKey()).toHaveLength(32);
  });

  it("names the path when the file is missing", () => {
    const path = join(dir, "does-not-exist");
    process.env.MYARC_KEY_PATH = path;
    expect(() => loadMasterKey()).toThrow(MasterKeyError);
    expect(() => loadMasterKey()).toThrow(path);
  });

  it("names MYARC_KEY_PATH when it is unset", () => {
    delete process.env.MYARC_KEY_PATH;
    expect(() => loadMasterKey()).toThrow(MasterKeyError);
    expect(() => loadMasterKey()).toThrow("MYARC_KEY_PATH");
  });

  it.each([
    ["empty", ""],
    ["too short", Buffer.alloc(16, 7).toString("base64")],
    ["too long", Buffer.alloc(48, 7).toString("base64")],
    ["not base64", "!".repeat(43) + "="],
    ["hex instead of base64", Buffer.alloc(32, 7).toString("hex")],
  ])("rejects a %s key without echoing it", (_label, contents) => {
    const path = useKeyFile(contents);
    let error: unknown;
    try {
      loadMasterKey();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MasterKeyError);
    const message = (error as Error).message;
    expect(message).toContain(path);
    if (contents) expect(message).not.toContain(contents);
  });
});

describe("encryptSecret and decryptSecret", () => {
  it.each(["smtp-password", "", "N0CALL ünïcødé 📻"])("round-trips %j", (text) => {
    const sealed = encryptSecret(text);
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(decryptSecret(sealed)).toBe(text);
  });

  it("uses a fresh nonce each time", () => {
    const a = encryptSecret("same");
    const b = encryptSecret("same");
    expect(a).not.toBe(b);
    const nonce = (s: string) => Buffer.from(s.slice(3), "base64url").subarray(0, 12);
    expect(nonce(a).equals(nonce(b))).toBe(false);
  });

  it("produces nonce, ciphertext and a 16-byte tag", () => {
    const raw = Buffer.from(encryptSecret("abcd").slice(3), "base64url");
    expect(raw).toHaveLength(12 + 4 + 16);
  });

  it("is AES-256-GCM under the myarc:secret-encryption subkey with v1: as additional data", async () => {
    const { createDecipheriv } = await import("node:crypto");
    const raw = Buffer.from(encryptSecret("N0CALL").slice(3), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", deriveKey("myarc:secret-encryption"), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from("v1:"));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const text = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
    expect(text.toString("utf8")).toBe("N0CALL");
  });

  it("reports a missing master key as a MasterKeyError naming the path", () => {
    const sealed = encryptSecret("api-key-123");
    const path = join(dir, "gone");
    process.env.MYARC_KEY_PATH = path;
    expect(() => decryptSecret(sealed)).toThrow(MasterKeyError);
    expect(() => decryptSecret(sealed)).toThrow(path);
  });

  it("fails when any byte is changed", () => {
    const sealed = encryptSecret("api-key-123");
    const raw = Buffer.from(sealed.slice(3), "base64url");
    for (let i = 0; i < raw.length; i++) {
      const copy = Buffer.from(raw);
      copy[i] = copy[i]! ^ 0x01;
      expect(() => decryptSecret(`v1:${copy.toString("base64url")}`)).toThrow(SecretDecryptError);
    }
  });

  it.each([
    ["truncated", (s: string) => s.slice(0, -4)],
    ["too short to hold a nonce and tag", () => "v1:AAAA"],
    ["unknown version", (s: string) => `v9:${s.slice(3)}`],
    ["no prefix", (s: string) => s.slice(3)],
    ["empty", () => ""],
    ["not base64url", (s: string) => `${s.slice(0, 10)}+/${s.slice(10)}`],
    ["padded", (s: string) => `${s}=`],
  ])("fails when %s", (_label, change) => {
    expect(() => decryptSecret(change(encryptSecret("api-key-123")))).toThrow(SecretDecryptError);
  });

  it("fails with a different master key", () => {
    const sealed = encryptSecret("api-key-123");
    useKeyFile(generateMasterKey());
    expect(() => decryptSecret(sealed)).toThrow(SecretDecryptError);
  });
});

describe("deriveKey", () => {
  it("gives the same 32-byte key for the same purpose", () => {
    const a = deriveKey("myarc:better-auth");
    expect(a).toHaveLength(32);
    expect(deriveKey("myarc:better-auth").equals(a)).toBe(true);
  });

  it("gives different keys for different purposes", () => {
    expect(deriveKey("myarc:a").equals(deriveKey("myarc:b"))).toBe(false);
    expect(deriveKey("myarc:a").equals(loadMasterKey())).toBe(false);
  });

  it("matches HKDF-SHA-256 with an empty salt", async () => {
    const { hkdfSync } = await import("node:crypto");
    const expected = Buffer.from(hkdfSync("sha256", loadMasterKey(), Buffer.alloc(0), "myarc:x", 32));
    expect(deriveKey("myarc:x").equals(expected)).toBe(true);
  });

  it("changes with the master key", () => {
    const a = deriveKey("myarc:x");
    useKeyFile(generateMasterKey());
    expect(deriveKey("myarc:x").equals(a)).toBe(false);
  });

  it("rejects an empty purpose", () => {
    expect(() => deriveKey("")).toThrow();
  });
});

describe("committed key files", () => {
  it("are not in the repository", () => {
    const root = join(import.meta.dirname, "../../..");
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    const keyLike = files.filter((file) => {
      let text: string;
      try {
        text = readFileSync(join(root, file), "utf8").trim();
      } catch {
        return false;
      }
      return /^[A-Za-z0-9+/]{43}=$/.test(text);
    });
    expect(keyLike).toEqual([]);
  });
});
