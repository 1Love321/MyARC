import { describe, expect, it } from "vitest";
import { GENESIS_HASH, canonicalJson, hashEntry, type HashedFields } from "./hash.ts";
import { verifyChain } from "./verify.ts";

const createdAt = new Date("2026-12-27T12:00:00.000Z");

function chain(length: number): (HashedFields & { hash: string })[] {
  const entries: (HashedFields & { hash: string })[] = [];
  let prevHash = GENESIS_HASH;
  for (let seq = 1; seq <= length; seq++) {
    const fields: HashedFields = {
      clubId: "00000000-0000-4000-8000-000000000001",
      seq,
      actor: "N0CALL",
      action: "member.update",
      targetType: "member",
      targetId: String(seq),
      before: { callsign: "N0CALL", dues: seq },
      after: { callsign: "N0CALL", dues: seq + 1 },
      createdAt,
      prevHash,
    };
    const hash = hashEntry(fields);
    entries.push({ ...fields, hash });
    prevHash = hash;
  }
  return entries;
}

describe("canonicalJson", () => {
  it("sorts keys at every level and has no spaces", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });
});

describe("hashEntry", () => {
  it("is SHA-256 hex over the canonical JSON, and the genesis value is 64 zeros", () => {
    expect(GENESIS_HASH).toBe("0".repeat(64));
    const [first] = chain(1);
    expect(first!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first!.prevHash).toBe(GENESIS_HASH);
  });

  it("does not depend on key order in before and after", () => {
    const [first] = chain(1);
    const reordered = { ...first!, before: { dues: 1, callsign: "N0CALL" } };
    expect(hashEntry(reordered)).toBe(first!.hash);
  });

  it("changes when any field changes, prev_hash included", () => {
    const [first] = chain(1);
    expect(hashEntry({ ...first!, actor: "N0CALL/2" })).not.toBe(first!.hash);
    expect(hashEntry({ ...first!, prevHash: "1".repeat(64) })).not.toBe(first!.hash);
  });
});

describe("verifyChain", () => {
  it("accepts an intact chain and an empty one", () => {
    expect(verifyChain(chain(3))).toEqual({ ok: true, count: 3 });
    expect(verifyChain([])).toEqual({ ok: true, count: 0 });
  });

  it("names an altered entry", () => {
    const entries = chain(3);
    entries[1] = { ...entries[1]!, after: { callsign: "N0CALL", dues: 999 } };
    expect(verifyChain(entries)).toEqual({ ok: false, seq: 2, problem: "altered" });
  });

  it("names the entry after a deleted one", () => {
    const entries = chain(3);
    entries.splice(1, 1);
    expect(verifyChain(entries)).toEqual({ ok: false, seq: 3, problem: "missing" });
  });

  it("names an entry whose link was rehashed to hide a deletion", () => {
    const entries = chain(3);
    const third = { ...entries[2]!, seq: 2 };
    entries.splice(1, 2, { ...third, hash: hashEntry(third) });
    expect(verifyChain(entries)).toEqual({ ok: false, seq: 2, problem: "missing" });
  });

  it("names a first entry that does not start from the genesis value", () => {
    const entries = chain(3).slice(1);
    expect(verifyChain(entries)).toEqual({ ok: false, seq: 2, problem: "missing" });
  });
});
