import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { env } from "../env.ts";

/**
 * Master key and secrets (P0-04, ADR 0003). Server code only.
 * Stored secrets look like `v1:<base64url(nonce | ciphertext | tag)>`, sealed
 * with AES-256-GCM under a subkey derived from the master key.
 */

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = "v1:";
const ENCRYPTION_PURPOSE = "myarc:secret-encryption";
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=$/;

export class MasterKeyError extends Error {
  override name = "MasterKeyError";
}

export class SecretDecryptError extends Error {
  override name = "SecretDecryptError";
}

const cache = new Map<string, Buffer>();

/** A new master key: 32 random bytes in base64, as the key file holds them. */
export function generateMasterKey(): string {
  return randomBytes(KEY_BYTES).toString("base64");
}

/** Reads the master key from the file at MYARC_KEY_PATH. */
export function loadMasterKey(): Buffer {
  const path = env.keyPath;
  if (!path) {
    throw new MasterKeyError("MYARC_KEY_PATH is not set; it must name the master key file.");
  }
  const cached = cache.get(path);
  if (cached) return cached;

  let text: string;
  try {
    text = readFileSync(path, "utf8").trim();
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code === "ENOENT" ? "was not found" : "could not be read";
    throw new MasterKeyError(`The master key file at ${path} (MYARC_KEY_PATH) ${reason}.`, { cause: error });
  }
  if (!BASE64_KEY.test(text)) {
    throw new MasterKeyError(
      `The master key file at ${path} (MYARC_KEY_PATH) must hold exactly 32 bytes in base64 (44 characters).`,
    );
  }
  const key = Buffer.from(text, "base64");
  cache.set(path, key);
  return key;
}

/** A 32-byte HKDF-SHA-256 subkey of the master key, with `purpose` as the info string. */
export function deriveKey(purpose: string): Buffer {
  if (!purpose) throw new Error("deriveKey needs a purpose, such as myarc:better-auth.");
  return Buffer.from(hkdfSync("sha256", loadMasterKey(), Buffer.alloc(0), purpose, KEY_BYTES));
}

/** Encrypts a secret for storage. */
export function encryptSecret(plaintext: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(ENCRYPTION_PURPOSE), nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(VERSION));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return VERSION + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString("base64url");
}

/** Decrypts a value from encryptSecret; throws SecretDecryptError if it was changed or the key differs. */
export function decryptSecret(sealed: string): string {
  if (!sealed.startsWith(VERSION)) {
    throw new SecretDecryptError("The secret has no known version prefix.");
  }
  const encoded = sealed.slice(VERSION.length);
  const raw = Buffer.from(encoded, "base64url");
  if (raw.toString("base64url") !== encoded) {
    throw new SecretDecryptError("The secret is not valid base64url.");
  }
  if (raw.length < NONCE_BYTES + TAG_BYTES) {
    throw new SecretDecryptError("The secret is too short to be valid.");
  }
  const nonce = raw.subarray(0, NONCE_BYTES);
  const tag = raw.subarray(raw.length - TAG_BYTES);
  const body = raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES);
  // Outside the try, so a missing or malformed key file gives its own MasterKeyError.
  const key = deriveKey(ENCRYPTION_PURPOSE);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(VERSION));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch (error) {
    throw new SecretDecryptError("The secret was changed or was encrypted with a different master key.", {
      cause: error,
    });
  }
}
