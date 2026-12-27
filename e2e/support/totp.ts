// The authenticator app's code: RFC 6238 with Better Auth's defaults (SHA-1, six digits, 30 seconds).
import { createHmac } from "node:crypto";

/** The current code for a base32 setup key, as an authenticator app would show it. */
export function totp(base32: string): string {
  let bits = "";
  for (const char of base32.replace(/[\s=]/g, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
