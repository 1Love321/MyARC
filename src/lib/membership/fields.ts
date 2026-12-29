// Club-defined application fields (P1-03, docs/specs/applications.md). Every function runs inside
// the caller's withClub transaction, so a change and its audit entry commit or roll back together.
import { and, asc, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { APPLICATION_FIELD_KINDS, applicationField, membershipType, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";

export type ApplicationField = typeof applicationField.$inferSelect;
export type ApplicationFieldKind = (typeof APPLICATION_FIELD_KINDS)[number];

/** What the club sets on an extra question. */
export type ApplicationFieldInput = {
  label: string;
  helpText: string;
  kind: ApplicationFieldKind;
  /** 2 to 50 distinct choices for a choice field; empty for every other kind. */
  choices: string[];
  required: boolean;
};

const FIELDS = ["label", "helpText", "kind", "choices", "required"] as const;
export type ApplicationFieldField = (typeof FIELDS)[number] | "id" | "membershipTypeId";

/** Input that breaks a rule, or a field that isn't in the club or can't change. The message is for logs. */
export class ApplicationFieldError extends Error {
  override name = "ApplicationFieldError";
  constructor(
    readonly field: ApplicationFieldField,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_LABEL_LENGTH = 200;
export const MAX_HELP_LENGTH = 500;
export const MAX_CHOICES = 50;
export const MAX_ANSWER_LENGTH = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(field: ApplicationFieldField, code: string, message: string): never {
  throw new ApplicationFieldError(field, code, message);
}

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Application fields must run inside withClub");
  return clubId;
}

/** Checks a whole field and returns it with text trimmed. */
function validate(input: ApplicationFieldInput): ApplicationFieldInput {
  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (!label) fail("label", "required", "A label is required");
  if (label.length > MAX_LABEL_LENGTH) fail("label", "tooLong", `The label is longer than ${MAX_LABEL_LENGTH} characters`);
  const helpText = typeof input.helpText === "string" ? input.helpText.trim() : "";
  if (helpText.length > MAX_HELP_LENGTH) fail("helpText", "tooLong", `The help text is longer than ${MAX_HELP_LENGTH} characters`);
  if (!APPLICATION_FIELD_KINDS.includes(input.kind)) fail("kind", "unknown", "Unknown kind of field");
  if (typeof input.required !== "boolean") fail("required", "required", "Required must be yes or no");
  if (!Array.isArray(input.choices) || input.choices.some((choice) => typeof choice !== "string")) fail("choices", "invalid", "Choices must be text");
  const choices = input.choices.map((choice) => choice.trim());
  if (input.kind !== "choice") {
    if (choices.length > 0) fail("choices", "notChoice", "Only a choice field has choices");
  } else {
    if (choices.length < 2) fail("choices", "tooFew", "A choice field needs at least 2 choices");
    if (choices.length > MAX_CHOICES) fail("choices", "tooMany", `A choice field has at most ${MAX_CHOICES} choices`);
    if (choices.some((choice) => !choice || choice.length > MAX_LABEL_LENGTH)) fail("choices", "length", "Each choice is 1 to 200 characters");
    if (new Set(choices).size !== choices.length) fail("choices", "duplicate", "Each choice must be different");
  }
  return { label, helpText, kind: input.kind, choices, required: input.required };
}

function pick(row: ApplicationFieldInput): ApplicationFieldInput {
  return Object.fromEntries(FIELDS.map((field) => [field, row[field]])) as ApplicationFieldInput;
}

async function assertTypeOpen(tx: ClubTransaction, clubId: string, typeId: string): Promise<void> {
  if (!UUID.test(typeId)) fail("membershipTypeId", "notFound", "The membership type is not in this club");
  const [type] = await tx
    .select({ retiredAt: membershipType.retiredAt })
    .from(membershipType)
    .where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, typeId)));
  if (!type) fail("membershipTypeId", "notFound", "The membership type is not in this club");
  if (type.retiredAt) fail("membershipTypeId", "retired", "The membership type is retired");
}

// Locks the row so concurrent changes to one field wait for each other.
async function findForChange(tx: ClubTransaction, clubId: string, id: string): Promise<ApplicationField> {
  if (!UUID.test(id)) fail("id", "notFound", "The field is not in this club");
  const [found] = await tx
    .select()
    .from(applicationField)
    .where(and(eq(applicationField.clubId, clubId), eq(applicationField.id, id)))
    .for("update");
  if (!found) fail("id", "notFound", "The field is not in this club");
  if (found.retiredAt) fail("id", "retired", "The field is retired");
  await assertTypeOpen(tx, clubId, found.membershipTypeId);
  return found;
}

/** Adds a field at the end of a type's form and returns its ID. */
export async function createApplicationField(tx: ClubTransaction, actor: string, typeId: string, input: ApplicationFieldInput): Promise<string> {
  const values = validate(input);
  const clubId = await currentClub(tx);
  await assertTypeOpen(tx, clubId, typeId);
  // One writer per type at a time, so two new fields never get the same position.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:application_field'), hashtext(${typeId}))`);
  const [last] = await tx
    .select({ position: applicationField.position })
    .from(applicationField)
    .where(and(eq(applicationField.clubId, clubId), eq(applicationField.membershipTypeId, typeId)))
    .orderBy(desc(applicationField.position))
    .limit(1);
  const position = (last?.position ?? 0) + 1;
  const [created] = await tx
    .insert(applicationField)
    .values({ ...values, clubId, membershipTypeId: typeId, position })
    .returning({ id: applicationField.id });
  await recordAudit(tx, {
    actor,
    action: "applicationField.create",
    targetType: "application_field",
    targetId: created!.id,
    after: { ...values, membershipTypeId: typeId, position },
  });
  return created!.id;
}

/** Changes some of a field's settings; the result must still be a valid field. Audits the changed settings. */
export async function updateApplicationField(
  tx: ClubTransaction,
  actor: string,
  id: string,
  changes: { [K in keyof ApplicationFieldInput]?: ApplicationFieldInput[K] | undefined },
): Promise<void> {
  const clubId = await currentClub(tx);
  const current = await findForChange(tx, clubId, id);
  const before = pick(current);
  const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const after = validate({ ...before, ...given } as ApplicationFieldInput);
  // Answers already given must still fit: the kind stays, and choices can be added but not removed or changed.
  if (after.kind !== before.kind) fail("kind", "fixed", "A field's kind can't change; retire it and add a new one");
  if (before.choices.some((choice) => !after.choices.includes(choice))) fail("choices", "removed", "A choice can't be removed or changed");
  const changed = FIELDS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
  if (changed.length === 0) return;
  await tx
    .update(applicationField)
    .set({ ...after, updatedAt: sql`now()` })
    .where(and(eq(applicationField.clubId, clubId), eq(applicationField.id, id)));
  await recordAudit(tx, {
    actor,
    action: "applicationField.update",
    targetType: "application_field",
    targetId: id,
    before: Object.fromEntries(changed.map((field) => [field, before[field]])),
    after: Object.fromEntries(changed.map((field) => [field, after[field]])),
  });
}

// One writer per type's form order at a time, taken before any row lock so moves and
// retirements of neighbouring fields can't deadlock.
async function lockForm(tx: ClubTransaction, clubId: string, id: string): Promise<void> {
  if (!UUID.test(id)) return;
  const [row] = await tx
    .select({ typeId: applicationField.membershipTypeId })
    .from(applicationField)
    .where(and(eq(applicationField.clubId, clubId), eq(applicationField.id, id)));
  if (row) await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:application_field'), hashtext(${row.typeId}))`);
}

/** Retires a field: it leaves the form, and answers already given keep their question. */
export async function retireApplicationField(tx: ClubTransaction, actor: string, id: string): Promise<void> {
  const clubId = await currentClub(tx);
  await lockForm(tx, clubId, id);
  await findForChange(tx, clubId, id);
  const [retired] = await tx
    .update(applicationField)
    .set({ retiredAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(applicationField.clubId, clubId), eq(applicationField.id, id)))
    .returning({ retiredAt: applicationField.retiredAt });
  await recordAudit(tx, {
    actor,
    action: "applicationField.retire",
    targetType: "application_field",
    targetId: id,
    before: { retiredAt: null },
    after: { retiredAt: retired!.retiredAt },
  });
}

/** Swaps a field with the offered field above or below it. Does nothing at the top or bottom. */
export async function moveApplicationField(tx: ClubTransaction, actor: string, id: string, direction: "up" | "down"): Promise<void> {
  const clubId = await currentClub(tx);
  await lockForm(tx, clubId, id);
  const field = await findForChange(tx, clubId, id);
  const up = direction === "up";
  const [neighbour] = await tx
    .select({ id: applicationField.id, position: applicationField.position })
    .from(applicationField)
    .where(
      and(
        eq(applicationField.clubId, clubId),
        eq(applicationField.membershipTypeId, field.membershipTypeId),
        isNull(applicationField.retiredAt),
        up ? lt(applicationField.position, field.position) : gt(applicationField.position, field.position),
      ),
    )
    .orderBy(up ? desc(applicationField.position) : asc(applicationField.position))
    .limit(1);
  if (!neighbour) return;
  const swap = (fieldId: string, position: number) =>
    tx
      .update(applicationField)
      .set({ position, updatedAt: sql`now()` })
      .where(and(eq(applicationField.clubId, clubId), eq(applicationField.id, fieldId)));
  await swap(field.id, neighbour.position);
  await swap(neighbour.id, field.position);
  for (const [targetId, from, to] of [
    [field.id, field.position, neighbour.position],
    [neighbour.id, neighbour.position, field.position],
  ] as const) {
    await recordAudit(tx, {
      actor,
      action: "applicationField.move",
      targetType: "application_field",
      targetId,
      before: { position: from },
      after: { position: to },
    });
  }
}

/** A type's fields in form order; offered fields only unless includeRetired is set. */
export async function listApplicationFields(
  tx: ClubTransaction,
  typeId: string,
  options: { includeRetired?: boolean } = {},
): Promise<ApplicationField[]> {
  if (!UUID.test(typeId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(applicationField)
    .where(
      and(
        eq(applicationField.clubId, clubId),
        eq(applicationField.membershipTypeId, typeId),
        options.includeRetired ? undefined : isNull(applicationField.retiredAt),
      ),
    )
    .orderBy(asc(applicationField.position), asc(applicationField.id));
}

export type Answer = string | boolean;
export type AnswerProblem = { fieldId: string; code: "required" | "tooLong" | "notYesNo" | "notDate" | "notAChoice" | "notText" };
export type AnswerCheck = { ok: true; answers: Record<string, Answer> } | { ok: false; problems: AnswerProblem[] };

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Checks answers against a form's fields and returns them normalised and keyed by field ID.
 * Unknown field IDs are dropped; an empty answer counts as unanswered. With complete, every
 * required field must be answered (a submitted application); without, partial answers are fine (a draft).
 */
export function checkAnswers(
  fields: Pick<ApplicationField, "id" | "kind" | "choices" | "required">[],
  answers: Record<string, unknown>,
  options: { complete: boolean },
): AnswerCheck {
  const result: Record<string, Answer> = {};
  const problems: AnswerProblem[] = [];
  for (const field of fields) {
    const raw = Object.hasOwn(answers, field.id) ? answers[field.id] : undefined;
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === undefined || value === null || value === "") {
      if (options.complete && field.required) problems.push({ fieldId: field.id, code: "required" });
      continue;
    }
    const problem = (code: AnswerProblem["code"]) => problems.push({ fieldId: field.id, code });
    if (field.kind === "yes_no") {
      if (typeof value === "boolean") result[field.id] = value;
      else problem("notYesNo");
    } else if (typeof value !== "string") {
      problem("notText");
    } else if (field.kind === "date") {
      if (isDate(value)) result[field.id] = value;
      else problem("notDate");
    } else if (field.kind === "choice") {
      if (field.choices.includes(value)) result[field.id] = value;
      else problem("notAChoice");
    } else if (value.length > MAX_ANSWER_LENGTH) {
      problem("tooLong");
    } else {
      result[field.id] = value;
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, answers: result };
}
