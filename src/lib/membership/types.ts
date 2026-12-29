// Membership types (P1-01, docs/specs/membership-types.md). Every function runs inside the
// caller's withClub transaction, so a change and its audit entry commit or roll back together.
// Queries filter on the club too; row-level security is the second guard (ADR 0002).
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { APPROVAL_MODES, membershipType, PRORATION_RULES, RENEWAL_MODELS, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";
import type { Proration, RenewalModel } from "./terms.ts";

export type MembershipType = typeof membershipType.$inferSelect;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** What the club sets on a membership type. */
export type MembershipTypeInput = {
  name: string;
  priceCents: number;
  /** 1 to 120, a whole number of years unless the renewal model is anniversary; null never expires. */
  termMonths: number | null;
  renewalModel: RenewalModel;
  proration: Proration;
  votes: boolean;
  eligibilityNotes: string;
  householdAllowed: boolean;
  /** Manual (an approver decides) or automatic once complete and paid; manual when left out (docs/specs/approvals.md). */
  approvalMode?: ApprovalMode;
};

const FIELDS = ["name", "priceCents", "termMonths", "renewalModel", "proration", "votes", "eligibilityNotes", "householdAllowed", "approvalMode"] as const;
export type MembershipTypeField = (typeof FIELDS)[number] | "id";

/**
 * Input that breaks a rule, or a type that isn't in the club or is retired. field and code
 * name the problem so a screen can show its own message next to the field; the message is for logs.
 */
export class MembershipTypeError extends Error {
  override name = "MembershipTypeError";
  constructor(
    readonly field: MembershipTypeField,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_NAME_LENGTH = 100;
export const MAX_NOTES_LENGTH = 2000;
export const MAX_PRICE_CENTS = 10_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Membership types must run inside withClub");
  return clubId;
}

function fail(field: MembershipTypeField, code: string, message: string): never {
  throw new MembershipTypeError(field, code, message);
}

/** Checks a whole type and returns it with the name trimmed. */
function validate(input: MembershipTypeInput): MembershipTypeInput {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) fail("name", "required", "A name is required");
  if (name.length > MAX_NAME_LENGTH) fail("name", "tooLong", `The name is longer than ${MAX_NAME_LENGTH} characters`);
  const { priceCents, termMonths, renewalModel, proration } = input;
  if (!Number.isInteger(priceCents)) fail("priceCents", "notWholeCents", "The price must be a whole number of cents");
  if (priceCents < 0) fail("priceCents", "negative", "The price can't be negative");
  if (priceCents > MAX_PRICE_CENTS) fail("priceCents", "tooLarge", "The price is too large");
  if (!RENEWAL_MODELS.includes(renewalModel)) fail("renewalModel", "unknown", "Unknown renewal model");
  if (!PRORATION_RULES.includes(proration)) fail("proration", "unknown", "Unknown proration rule");
  if (termMonths !== null) {
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120) fail("termMonths", "outOfRange", "The term must be 1 to 120 months");
    if (renewalModel !== "anniversary" && termMonths % 12 !== 0) fail("termMonths", "wholeYears", "A calendar or fiscal year term must be whole years");
  }
  if (renewalModel === "anniversary" && proration !== "none") fail("proration", "anniversary", "Anniversary terms are not prorated");
  if (typeof input.eligibilityNotes !== "string" || input.eligibilityNotes.length > MAX_NOTES_LENGTH) {
    fail("eligibilityNotes", "tooLong", `The eligibility notes are longer than ${MAX_NOTES_LENGTH} characters`);
  }
  if (typeof input.votes !== "boolean") fail("votes", "required", "Voting rights must be yes or no");
  if (typeof input.householdAllowed !== "boolean") fail("householdAllowed", "required", "Household members must be yes or no");
  const approvalMode = input.approvalMode ?? "manual";
  if (!APPROVAL_MODES.includes(approvalMode)) fail("approvalMode", "unknown", "Unknown approval mode");
  return { ...pick(input), name, approvalMode };
}

function pick(row: MembershipTypeInput): MembershipTypeInput {
  return Object.fromEntries(FIELDS.map((field) => [field, row[field]])) as MembershipTypeInput;
}

async function assertNameFree(tx: ClubTransaction, clubId: string, name: string, exceptId?: string): Promise<void> {
  const [taken] = await tx
    .select({ id: membershipType.id })
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.name, name), exceptId ? ne(membershipType.id, exceptId) : undefined));
  if (taken) fail("name", "taken", "Another membership type has this name");
}

// Locks the row so concurrent changes to one type wait for each other.
// Two writers can pass assertNameFree at once; the unique constraint catches the second.
async function nameTakenOnRace<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause;
    if (cause?.constraint === "membership_type_club_id_name_unique") fail("name", "taken", "Another membership type has this name");
    throw error;
  }
}

async function findForChange(tx: ClubTransaction, clubId: string, id: string): Promise<MembershipType> {
  if (!UUID.test(id)) fail("id", "notFound", "The membership type is not in this club");
  const [found] = await tx
    .select()
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, id)))
    .for("update");
  if (!found) fail("id", "notFound", "The membership type is not in this club");
  if (found.retiredAt) fail("id", "retired", "The membership type is retired");
  return found;
}

/** Creates a membership type and returns its ID. */
export async function createMembershipType(tx: ClubTransaction, actor: string, input: MembershipTypeInput): Promise<string> {
  const values = validate(input);
  const clubId = await currentClub(tx);
  await assertNameFree(tx, clubId, values.name);
  const [created] = await nameTakenOnRace(
    tx
      .insert(membershipType)
      .values({ ...values, clubId })
      .returning({ id: membershipType.id }),
  );
  await recordAudit(tx, { actor, action: "membershipType.create", targetType: "membership_type", targetId: created!.id, after: values });
  return created!.id;
}

/** Changes some of a type's fields; the result must still be a valid type. Audits the changed fields. */
export async function updateMembershipType(
  tx: ClubTransaction,
  actor: string,
  id: string,
  changes: { [K in keyof MembershipTypeInput]?: MembershipTypeInput[K] | undefined },
): Promise<void> {
  const clubId = await currentClub(tx);
  const current = await findForChange(tx, clubId, id);
  const before = pick(current);
  // A field left out or given as undefined keeps its stored value.
  const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const after = validate({ ...before, ...given });
  await assertNameFree(tx, clubId, after.name, id);
  const changed = FIELDS.filter((field) => before[field] !== after[field]);
  if (changed.length === 0) return;
  await nameTakenOnRace(
    tx
      .update(membershipType)
      .set({ ...after, updatedAt: sql`now()` })
      .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, id))),
  );
  await recordAudit(tx, {
    actor,
    action: "membershipType.update",
    targetType: "membership_type",
    targetId: id,
    before: Object.fromEntries(changed.map((field) => [field, before[field]])),
    after: Object.fromEntries(changed.map((field) => [field, after[field]])),
  });
}

/** Retires a type: it stays on existing terms but is no longer offered. */
export async function retireMembershipType(tx: ClubTransaction, actor: string, id: string): Promise<void> {
  const clubId = await currentClub(tx);
  await findForChange(tx, clubId, id);
  const [retired] = await tx
    .update(membershipType)
    .set({ retiredAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, id)))
    .returning({ retiredAt: membershipType.retiredAt });
  await recordAudit(tx, {
    actor,
    action: "membershipType.retire",
    targetType: "membership_type",
    targetId: id,
    before: { retiredAt: null },
    after: { retiredAt: retired!.retiredAt },
  });
}

/** The club's membership types by name; offered types only unless includeRetired is set. */
export async function listMembershipTypes(tx: ClubTransaction, options: { includeRetired?: boolean } = {}): Promise<MembershipType[]> {
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), options.includeRetired ? undefined : isNull(membershipType.retiredAt)))
    .orderBy(asc(membershipType.name), asc(membershipType.id));
}

/** One of the club's membership types, retired or not, or null. */
export async function getMembershipType(tx: ClubTransaction, id: string): Promise<MembershipType | null> {
  if (!UUID.test(id)) return null;
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, id)));
  return found ?? null;
}
