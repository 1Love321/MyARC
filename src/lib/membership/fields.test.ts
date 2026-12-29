import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { applicationField, auditEntry, club, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  ApplicationFieldError,
  checkAnswers,
  createApplicationField,
  createMembershipType,
  listApplicationFields,
  moveApplicationField,
  retireApplicationField,
  retireMembershipType,
  updateApplicationField,
  type ApplicationFieldInput,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);

const type = (name: string): MembershipTypeInput => ({
  name,
  priceCents: 2500,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
});
const band: ApplicationFieldInput = {
  label: "Which band do you use most?",
  helpText: "",
  kind: "choice",
  choices: ["2 m", "70 cm", "HF"],
  required: true,
};
const text = (label: string, required = false): ApplicationFieldInput => ({ label, helpText: "", kind: "text", choices: [], required });

const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof ApplicationFieldError ? `${error.field}:${error.code}` : String(error)),
  );
const labels = async (typeId: string, includeRetired = false) =>
  (await inA((tx) => listApplicationFields(tx, typeId, { includeRetired }))).map((f) => f.label);

let typeId = "";
let otherTypeId = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  typeId = await inA((tx) => createMembershipType(tx, actor, type("Individual")));
  otherTypeId = await inA((tx) => createMembershipType(tx, actor, type("Student")));
});

describe("application fields", () => {
  it("creates fields at the end of the form, audited, and lists them in order", async () => {
    const id = await inA((tx) => createApplicationField(tx, actor, typeId, { ...band, label: "  Which band do you use most?  " }));
    await inA((tx) => createApplicationField(tx, actor, typeId, text("Where did you hear about us?")));
    await inA((tx) => createApplicationField(tx, actor, otherTypeId, text("School")));
    expect(await labels(typeId)).toEqual(["Which band do you use most?", "Where did you hear about us?"]);
    expect(await labels(otherTypeId)).toEqual(["School"]);
    const [entry] = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id))),
    );
    expect(entry).toMatchObject({ action: "applicationField.create", targetType: "application_field" });
    expect(entry!.after).toMatchObject({ label: "Which band do you use most?", choices: band.choices, membershipTypeId: typeId, position: 1 });
  });

  it("rejects invalid fields and writes nothing", async () => {
    const before = await labels(typeId, true);
    const cases: [ApplicationFieldInput, string][] = [
      [text(" "), "label:required"],
      [text("x".repeat(201)), "label:tooLong"],
      [{ ...text("Notes"), helpText: "x".repeat(501) }, "helpText:tooLong"],
      [{ ...text("Notes"), kind: "number" as never }, "kind:unknown"],
      [{ ...band, choices: ["HF"] }, "choices:tooFew"],
      [{ ...band, choices: ["HF", "hf ", "HF "] }, "choices:duplicate"],
      [{ ...band, choices: ["HF", " "] }, "choices:length"],
      [{ ...band, choices: Array.from({ length: 51 }, (_, i) => `Band ${i}`) }, "choices:tooMany"],
      [{ ...text("Licensed?"), kind: "yes_no", choices: ["Yes", "No"] }, "choices:notChoice"],
    ];
    for (const [input, expected] of cases) expect(await fieldError(inA((tx) => createApplicationField(tx, actor, typeId, input)))).toBe(expected);
    expect(await labels(typeId, true)).toEqual(before);
  });

  it("updates only what changed, audits it, and keeps old answers valid", async () => {
    const id = await inA((tx) => createApplicationField(tx, actor, typeId, { ...band, label: "Antenna" }));
    await inA((tx) => updateApplicationField(tx, actor, id, { label: "Antenna type", choices: [...band.choices, "6 m"], required: undefined }));
    const [row] = await inA((tx) => tx.select().from(applicationField).where(eq(applicationField.id, id)));
    expect(row).toMatchObject({ label: "Antenna type", kind: "choice", choices: [...band.choices, "6 m"], required: true });
    const entries = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id))).orderBy(asc(auditEntry.seq)),
    );
    expect(entries.map((e) => e.action)).toEqual(["applicationField.create", "applicationField.update"]);
    expect(entries[1]!.before).toEqual({ label: "Antenna", choices: band.choices });
    expect(entries[1]!.after).toEqual({ label: "Antenna type", choices: [...band.choices, "6 m"] });
    await inA((tx) => updateApplicationField(tx, actor, id, { label: "Antenna type" }));
    expect(await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, id)))).toHaveLength(2);
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, id, { kind: "text", choices: [] })))).toBe("kind:fixed");
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, id, { choices: ["2 m", "70 cm"] })))).toBe("choices:removed");
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, id, { choices: ["2 m", "70cm", "HF", "6 m"] })))).toBe(
      "choices:removed",
    );
  });

  it("moves a field past offered neighbours only, and not past the ends", async () => {
    const t = await inA((tx) => createMembershipType(tx, actor, type("Family")));
    const ids: string[] = [];
    for (const label of ["A", "B", "C"]) ids.push(await inA((tx) => createApplicationField(tx, actor, t, text(label))));
    await inA((tx) => retireApplicationField(tx, actor, ids[1]!));
    await inA((tx) => moveApplicationField(tx, actor, ids[2]!, "up"));
    expect(await labels(t)).toEqual(["C", "A"]);
    await inA((tx) => moveApplicationField(tx, actor, ids[2]!, "up"));
    expect(await labels(t)).toEqual(["C", "A"]);
    await inA((tx) => moveApplicationField(tx, actor, ids[2]!, "down"));
    expect(await labels(t)).toEqual(["A", "C"]);
    expect(await labels(t, true)).toEqual(["A", "B", "C"]);
    const moves = async (fieldId: string) =>
      (
        await inA((tx) =>
          tx
            .select()
            .from(auditEntry)
            .where(and(eq(auditEntry.targetId, fieldId), eq(auditEntry.action, "applicationField.move")))
            .orderBy(asc(auditEntry.seq)),
        )
      ).map((e) => [e.before, e.after]);
    expect(await moves(ids[2]!)).toEqual([
      [{ position: 3 }, { position: 1 }],
      [{ position: 1 }, { position: 3 }],
    ]);
    expect(await moves(ids[0]!)).toEqual([
      [{ position: 1 }, { position: 3 }],
      [{ position: 3 }, { position: 1 }],
    ]);
  });

  it("keeps a retired field, and a retired field or type can't be changed", async () => {
    const t = await inA((tx) => createMembershipType(tx, actor, type("Retiring")));
    const id = await inA((tx) => createApplicationField(tx, actor, t, text("Old question")));
    await inA((tx) => retireApplicationField(tx, actor, id));
    const [retire] = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "applicationField.retire"))),
    );
    expect(retire!.before).toEqual({ retiredAt: null });
    expect(retire!.after).toMatchObject({ retiredAt: expect.any(String) });
    expect(await labels(t)).toEqual([]);
    expect(await labels(t, true)).toEqual(["Old question"]);
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, id, { label: "New" })))).toBe("id:retired");
    expect(await fieldError(inA((tx) => retireApplicationField(tx, actor, id)))).toBe("id:retired");
    const live = await inA((tx) => createApplicationField(tx, actor, t, text("Live question")));
    await inA((tx) => retireMembershipType(tx, actor, t));
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, live, { label: "New" })))).toBe("membershipTypeId:retired");
    expect(await fieldError(inA((tx) => createApplicationField(tx, actor, t, text("Another"))))).toBe("membershipTypeId:retired");
  });

  it("keeps another club's types and fields apart", async () => {
    const [field] = await inA((tx) => listApplicationFields(tx, typeId));
    expect(await inB((tx) => listApplicationFields(tx, typeId))).toEqual([]);
    expect(await fieldError(inB((tx) => createApplicationField(tx, actor, typeId, text("Sneaky"))))).toBe("membershipTypeId:notFound");
    expect(await fieldError(inB((tx) => updateApplicationField(tx, actor, field!.id, { label: "Sneaky" })))).toBe("id:notFound");
    expect(await fieldError(inB((tx) => retireApplicationField(tx, actor, field!.id)))).toBe("id:notFound");
    expect(await fieldError(inB((tx) => moveApplicationField(tx, actor, field!.id, "down")))).toBe("id:notFound");
    expect(await fieldError(inA((tx) => updateApplicationField(tx, actor, "not-a-uuid", { label: "x" })))).toBe("id:notFound");
  });

  it("is rejected by the database when the kind is unknown or the type is in another club", async () => {
    const cause = (promise: Promise<unknown>) => promise.then(() => "no error", (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
    const row = { membershipTypeId: typeId, label: "Raw", kind: "text" as const, position: 99 };
    expect(await cause(inA((tx) => tx.insert(applicationField).values({ ...row, kind: "number" as never })))).toBe("application_field_kind");
    const typeInB = await inB((tx) => createMembershipType(tx, actor, type("Club B type")));
    expect(await cause(inA((tx) => tx.insert(applicationField).values({ ...row, membershipTypeId: typeInB })))).toBe("application_field_type_fk");
  });
});

describe("checkAnswers", () => {
  const fields = [
    { id: "band", kind: "choice" as const, choices: ["2 m", "HF"], required: true },
    { id: "heard", kind: "text" as const, choices: [], required: false },
    { id: "licensed", kind: "yes_no" as const, choices: [], required: true },
    { id: "since", kind: "date" as const, choices: [], required: false },
  ];

  it("normalises answers, drops unknown fields and leaves out empty optional ones", () => {
    expect(checkAnswers(fields, { band: "HF", heard: "  A friend ", licensed: false, since: "", extra: "x" }, { complete: true })).toEqual({
      ok: true,
      answers: { band: "HF", heard: "A friend", licensed: false },
    });
  });

  it("needs required answers only when complete", () => {
    expect(checkAnswers(fields, { heard: "Swapfest" }, { complete: false })).toEqual({ ok: true, answers: { heard: "Swapfest" } });
    expect(checkAnswers(fields, { band: " ", heard: "Swapfest" }, { complete: true })).toEqual({
      ok: false,
      problems: [
        { fieldId: "band", code: "required" },
        { fieldId: "licensed", code: "required" },
      ],
    });
  });

  it("reports answers of the wrong shape", () => {
    const result = checkAnswers(
      fields,
      { band: "6 m", heard: "x".repeat(2001), licensed: "yes", since: "2027-02-30" },
      { complete: false },
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        { fieldId: "band", code: "notAChoice" },
        { fieldId: "heard", code: "tooLong" },
        { fieldId: "licensed", code: "notYesNo" },
        { fieldId: "since", code: "notDate" },
      ],
    });
    expect(checkAnswers(fields, { heard: 42, since: "2028-02-29" }, { complete: false })).toEqual({
      ok: false,
      problems: [{ fieldId: "heard", code: "notText" }],
    });
  });
});
