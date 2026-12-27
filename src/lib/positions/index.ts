// Positions and terms (P0-08, P0-09): a position's roles reach whoever holds it, and every
// term stays on record. Every function runs inside the caller's withClub transaction, so a
// change and its audit entry commit or roll back together. Queries filter on the club too;
// row-level security is the second guard (ADR 0002).
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { person, position, positionTerm, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";

export { heldPositions } from "./held.ts";

/** A position or person is not in the transaction's club, or a move is not allowed. */
export class PositionError extends Error {
  override name = "PositionError";
}

/** One term in a position's history. Dates are YYYY-MM-DD; endDate is null for an open term. */
export type PositionTerm = {
  termId: string;
  positionId: string;
  positionName: string;
  personId: string;
  personName: string;
  startDate: string;
  endDate: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Positions must run inside withClub");
  return clubId;
}

// A real calendar date in YYYY-MM-DD form; 2027-02-30 is rejected.
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Creates a position and returns its ID. */
export async function createPosition(tx: ClubTransaction, actor: string, name: string): Promise<string> {
  const clubId = await currentClub(tx);
  const [created] = await tx.insert(position).values({ clubId, name }).returning({ id: position.id });
  await recordAudit(tx, {
    actor,
    action: "position.create",
    targetType: "position",
    targetId: created!.id,
    after: { name },
  });
  return created!.id;
}

/**
 * Hands a position to a new person on `date` (YYYY-MM-DD): the open term ends on that date and
 * the new term starts on it. The caller's transaction commits both, with one audit entry.
 * Returns the new term's ID.
 */
export async function movePosition(
  tx: ClubTransaction,
  actor: string,
  positionId: string,
  newPersonId: string,
  date: string,
): Promise<string> {
  if (!UUID.test(positionId)) throw new PositionError("The position is not in this club");
  if (!UUID.test(newPersonId)) throw new PositionError("The person is not in this club");
  if (!isDate(date)) throw new PositionError("The date must be a calendar date (YYYY-MM-DD)");
  const clubId = await currentClub(tx);
  // Locking the position makes concurrent moves of it wait for each other.
  const [found] = await tx
    .select({ id: position.id })
    .from(position)
    .where(and(eq(position.clubId, clubId), eq(position.id, positionId)))
    .for("update");
  if (!found) throw new PositionError("The position is not in this club");
  const [who] = await tx
    .select({ id: person.id })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, newPersonId)));
  if (!who) throw new PositionError("The person is not in this club");

  const [open] = await tx
    .select()
    .from(positionTerm)
    .where(and(eq(positionTerm.clubId, clubId), eq(positionTerm.positionId, positionId), isNull(positionTerm.endDate)));
  if (open?.personId === newPersonId) throw new PositionError("The person already holds this position");
  if (open && date < open.startDate) throw new PositionError("The move is dated before the current term started");
  if (open) {
    await tx
      .update(positionTerm)
      .set({ endDate: date })
      .where(and(eq(positionTerm.clubId, clubId), eq(positionTerm.id, open.id)));
  }
  const [started] = await tx
    .insert(positionTerm)
    .values({ clubId, positionId, personId: newPersonId, startDate: date })
    .returning({ id: positionTerm.id });
  await recordAudit(tx, {
    actor,
    action: "position.move",
    targetType: "position",
    targetId: positionId,
    before: { personId: open?.personId ?? null, termId: open?.id ?? null },
    after: { personId: newPersonId, termId: started!.id, date },
  });
  return started!.id;
}

/** Every term of one position, or of all the club's positions, by position name then start date. */
export async function positionHistory(tx: ClubTransaction, positionId?: string): Promise<PositionTerm[]> {
  if (positionId !== undefined && !UUID.test(positionId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select({
      termId: positionTerm.id,
      positionId: position.id,
      positionName: position.name,
      personId: person.id,
      personName: person.name,
      startDate: positionTerm.startDate,
      endDate: positionTerm.endDate,
    })
    .from(positionTerm)
    .innerJoin(position, and(eq(position.clubId, positionTerm.clubId), eq(position.id, positionTerm.positionId)))
    .innerJoin(person, and(eq(person.clubId, positionTerm.clubId), eq(person.id, positionTerm.personId)))
    .where(and(eq(positionTerm.clubId, clubId), positionId ? eq(positionTerm.positionId, positionId) : undefined))
    .orderBy(asc(position.name), asc(positionTerm.startDate), asc(positionTerm.createdAt));
}

/** A position with the person whose term covers today; personId, personName and startDate are null when it is vacant. */
export type CurrentHolder = {
  positionId: string;
  positionName: string;
  personId: string | null;
  personName: string | null;
  startDate: string | null;
};

/** Every position in the club, by name, with today's holder (the term `can` counts); the latest-started term if two cover today. */
export async function currentHolders(tx: ClubTransaction): Promise<CurrentHolder[]> {
  const clubId = await currentClub(tx);
  const today = sql`current_date`;
  return tx
    .selectDistinctOn([position.name, position.id], {
      positionId: position.id,
      positionName: position.name,
      personId: person.id,
      personName: person.name,
      startDate: positionTerm.startDate,
    })
    .from(position)
    .leftJoin(
      positionTerm,
      and(
        eq(positionTerm.clubId, position.clubId),
        eq(positionTerm.positionId, position.id),
        lte(positionTerm.startDate, today),
        or(isNull(positionTerm.endDate), gt(positionTerm.endDate, today)),
      ),
    )
    .leftJoin(person, and(eq(person.clubId, positionTerm.clubId), eq(person.id, positionTerm.personId)))
    .where(eq(position.clubId, clubId))
    .orderBy(asc(position.name), asc(position.id), desc(positionTerm.startDate));
}
