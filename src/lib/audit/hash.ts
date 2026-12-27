import { createHash } from "node:crypto";

/** The prev_hash of a club's first audit entry. */
export const GENESIS_HASH = "0".repeat(64);

/** The fields of an audit entry that its hash covers: every column except hash itself. */
export type HashedFields = {
  clubId: string;
  seq: number;
  actor: string;
  action: string;
  targetType: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
  prevHash: string;
};

/** JSON with object keys sorted at every level and no spaces, so equal values give equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** SHA-256, as lowercase hex, of the canonical JSON of an entry's fields. */
export function hashEntry(entry: HashedFields): string {
  const fields = {
    clubId: entry.clubId,
    seq: entry.seq,
    actor: entry.actor,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    createdAt: entry.createdAt.toISOString(),
    prevHash: entry.prevHash,
  };
  return createHash("sha256").update(canonicalJson(fields)).digest("hex");
}
