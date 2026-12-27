// The audit log (P0-11): append an entry with recordAudit inside the withClub transaction
// that makes the change, so the entry commits or rolls back with it.
import { desc, sql } from "drizzle-orm";
import { auditEntry, type ClubTransaction } from "../../db/index.ts";
import { GENESIS_HASH, hashEntry, type HashedFields } from "./hash.ts";

export type AuditInput = {
  /** Who did it: a person's ID, or "system". */
  actor: string;
  /** What they did, such as "member.update". */
  action: string;
  targetType: string;
  targetId?: string | null;
  /** The record's fields before and after, as a JSON object; leave out when there is none. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};

export type AuditEntry = typeof auditEntry.$inferSelect;

// Stores values the way jsonb will give them back (dates become strings), so the hash matches.
// Only objects: Drizzle parses a jsonb string a second time on read, which would change the hash.
function asStored(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new TypeError("before and after must be JSON objects");
  return JSON.parse(JSON.stringify(value));
}

/** Appends an entry to the current club's chain and returns it. */
export async function recordAudit(tx: ClubTransaction, input: AuditInput): Promise<AuditEntry> {
  const { rows } = await tx.execute<{ club_id: string | null }>(
    sql`select nullif(current_setting('app.club_id', true), '') as club_id`,
  );
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("recordAudit must run inside withClub");

  // One writer per club at a time, until the transaction ends, so the chain never forks.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:audit'), hashtext(${clubId}))`);
  const [last] = await tx
    .select({ seq: auditEntry.seq, hash: auditEntry.hash })
    .from(auditEntry)
    .orderBy(desc(auditEntry.seq))
    .limit(1);

  const fields: HashedFields = {
    clubId,
    seq: (last?.seq ?? 0) + 1,
    actor: input.actor,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    before: asStored(input.before),
    after: asStored(input.after),
    createdAt: new Date(),
    prevHash: last?.hash ?? GENESIS_HASH,
  };
  const [entry] = await tx.insert(auditEntry).values({ ...fields, hash: hashEntry(fields) }).returning();
  return entry!;
}
