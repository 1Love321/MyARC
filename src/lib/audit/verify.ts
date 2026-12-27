import { asc } from "drizzle-orm";
import { auditEntry, club, withClub } from "../../db/index.ts";
import { GENESIS_HASH, hashEntry, type HashedFields } from "./hash.ts";

export type ChainResult =
  | { ok: true; count: number }
  /** altered: the entry no longer matches its hash. missing: an entry before it is gone. */
  | { ok: false; seq: number; problem: "altered" | "missing" };

/** Checks a club's entries, in seq order, and names the first one that is wrong. */
export function verifyChain(entries: readonly (HashedFields & { hash: string })[]): ChainResult {
  let expectedSeq = 1;
  let prevHash = GENESIS_HASH;
  for (const entry of entries) {
    if (entry.seq !== expectedSeq || entry.prevHash !== prevHash) {
      return { ok: false, seq: entry.seq, problem: "missing" };
    }
    if (hashEntry(entry) !== entry.hash) return { ok: false, seq: entry.seq, problem: "altered" };
    expectedSeq++;
    prevHash = entry.hash;
  }
  return { ok: true, count: entries.length };
}

/** Reads a club's whole audit log and checks its chain. Null when there is no such club. */
export async function verifyClub(clubId: string): Promise<ChainResult | null> {
  return withClub(clubId, async (tx) => {
    if ((await tx.select({ id: club.id }).from(club)).length === 0) return null;
    return verifyChain(await tx.select().from(auditEntry).orderBy(asc(auditEntry.seq)));
  });
}
