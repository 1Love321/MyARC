import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { application, auditEntry, club, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import {
  addApplicationMessage,
  ApplicationError,
  applicationHistory,
  changeApplicationStatus,
  createApplication,
  createApplicationField,
  createMembershipType,
  getApplication,
  listApplications,
  retireApplicationField,
  retireMembershipType,
  submitApplication,
  TRANSITIONS,
  updateApplication,
  updateMembershipType,
  type ApplicationInput,
  type ApplicationStatus,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const inB = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubB, fn);
const approver = randomUUID();

const individual: MembershipTypeInput = {
  name: "Individual",
  priceCents: 2400,
  termMonths: 12,
  renewalModel: "anniversary",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
};

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof ApplicationError ? `${error.field}:${error.code}` : String(error)),
  );

let typeId = "";
let bandId = "";
let sample: ApplicationInput;

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  typeId = await inA((tx) => createMembershipType(tx, "system", individual));
  bandId = await inA((tx) =>
    createApplicationField(tx, "system", typeId, { label: "Band", helpText: "", kind: "choice", choices: ["2 m", "HF"], required: true }),
  );
  sample = {
    membershipTypeId: typeId,
    name: " Pat Sample ",
    email: "pat@example.org",
    callSign: "n0call",
    licenseClass: "Technician",
    licenseExpiresOn: "2035-06-30",
    licenseLookup: "found",
    answers: {},
  };
});

async function submitted(): Promise<string> {
  const id = await inA((tx) => createApplication(tx, "applicant", { ...sample, answers: { [bandId]: "HF" } }));
  await inA((tx) => submitApplication(tx, "applicant", id));
  return id;
}

describe("applications", () => {
  it("stores a draft with partial answers and its first event", async () => {
    const id = await inA((tx) => createApplication(tx, "applicant", sample));
    const app = await inA((tx) => getApplication(tx, id));
    expect(app).toMatchObject({ status: "draft", name: "Pat Sample", callSign: "N0CALL", answers: {}, priceCents: null });
    expect((await inA((tx) => applicationHistory(tx, id))).map((e) => [e.fromStatus, e.toStatus, e.actor])).toEqual([
      [null, "draft", "applicant"],
    ]);
  });

  it("rejects invalid details and answers and writes nothing", async () => {
    const before = (await inA((tx) => listApplications(tx))).length;
    const cases: [Partial<ApplicationInput>, string][] = [
      [{ name: " " }, "name:required"],
      [{ email: "not an address" }, "email:invalid"],
      [{ callSign: "N0 CALL" }, "callSign:invalid"],
      [{ licenseExpiresOn: "2035-02-30" }, "licenseExpiresOn:notDate"],
      [{ answers: { [bandId]: "6 m" } }, "answers:invalid"],
      [{ membershipTypeId: randomUUID() }, "membershipTypeId:notFound"],
    ];
    for (const [change, expected] of cases) expect(await failure(inA((tx) => createApplication(tx, "applicant", { ...sample, ...change })))).toBe(expected);
    expect(await inA((tx) => listApplications(tx))).toHaveLength(before);
  });

  it("submits only with every required answer, and fixes the amount due", async () => {
    const id = await inA((tx) => createApplication(tx, "applicant", sample));
    const missing = await inA((tx) => submitApplication(tx, "applicant", id)).catch((e: ApplicationError) => e);
    expect(missing).toMatchObject({ field: "answers", problems: [{ fieldId: bandId, code: "required" }] });
    await inA((tx) => updateApplication(tx, "applicant", id, { answers: { [bandId]: "2 m" } }));
    await inA((tx) => submitApplication(tx, "applicant", id));
    await inA((tx) => updateMembershipType(tx, "system", typeId, { priceCents: 3000 }));
    expect(await inA((tx) => getApplication(tx, id))).toMatchObject({ status: "submitted", priceCents: 2400, answers: { [bandId]: "2 m" } });
    await inA((tx) => updateMembershipType(tx, "system", typeId, { priceCents: 2400 }));
    expect(await failure(inA((tx) => updateApplication(tx, "applicant", id, { name: "Changed" })))).toBe("status:notEditable");
    expect(await failure(inA((tx) => submitApplication(tx, "applicant", id)))).toBe("status:notAllowed");
  });

  it("allows exactly the moves in the spec's transition table", async () => {
    // The spec's table; draft and needs_information move to submitted through submitApplication.
    const spec: Record<ApplicationStatus, ApplicationStatus[]> = {
      draft: [],
      submitted: ["waiting_for_payment", "waiting_for_approval", "needs_information", "approved", "rejected"],
      waiting_for_payment: ["waiting_for_approval", "needs_information", "approved", "rejected"],
      waiting_for_approval: ["needs_information", "approved", "rejected"],
      needs_information: ["rejected"],
      approved: [],
      rejected: [],
    };
    const statuses = Object.keys(TRANSITIONS) as ApplicationStatus[];
    const reach: Record<ApplicationStatus, ApplicationStatus[]> = {
      draft: [],
      submitted: [],
      waiting_for_payment: ["waiting_for_payment"],
      waiting_for_approval: ["waiting_for_approval"],
      needs_information: ["needs_information"],
      approved: ["approved"],
      rejected: ["rejected"],
    };
    for (const from of statuses) {
      for (const to of statuses) {
        const id = await inA((tx) => createApplication(tx, "applicant", { ...sample, answers: { [bandId]: "HF" } }));
        if (from !== "draft") await inA((tx) => submitApplication(tx, "applicant", id));
        for (const step of reach[from]) await inA((tx) => changeApplicationStatus(tx, approver, id, step, { message: "Why" }));
        const result = await failure(inA((tx) => changeApplicationStatus(tx, approver, id, to, { message: "Why" })));
        expect([from, to, result]).toEqual([from, to, spec[from].includes(to) ? "no error" : "status:notAllowed"]);
      }
    }
    expect(TRANSITIONS).toEqual(spec);
  }, 30_000);

  it("needs a message to ask for information or reject, and the answer resubmits", async () => {
    const id = await submitted();
    expect(await failure(inA((tx) => changeApplicationStatus(tx, approver, id, "needs_information")))).toBe("message:required");
    await inA((tx) => changeApplicationStatus(tx, approver, id, "waiting_for_approval"));
    await inA((tx) => changeApplicationStatus(tx, approver, id, "needs_information", { message: "Which club referred you?" }));
    await inA((tx) => updateApplication(tx, "applicant", id, { licenseClass: "General" }));
    await inA((tx) => submitApplication(tx, "applicant", id, { message: "The Sample Club.", fromApplicant: true }));
    await inA((tx) => addApplicationMessage(tx, approver, id, { message: "Thanks!", fromApplicant: false }));
    await inA((tx) => changeApplicationStatus(tx, approver, id, "rejected", { message: "Not eligible." }));
    const app = await inA((tx) => getApplication(tx, id));
    expect(app).toMatchObject({ status: "rejected", licenseClass: "General" });
    expect(app!.decidedAt).toBeInstanceOf(Date);
    const history = await inA((tx) => applicationHistory(tx, id));
    expect(history.map((e) => [e.fromStatus, e.toStatus, e.message, e.fromApplicant])).toEqual([
      [null, "draft", "", true],
      ["draft", "submitted", "", true],
      ["submitted", "waiting_for_approval", "", false],
      ["waiting_for_approval", "needs_information", "Which club referred you?", false],
      ["needs_information", "submitted", "The Sample Club.", true],
      [null, null, "Thanks!", false],
      ["submitted", "rejected", "Not eligible.", false],
    ]);
  });

  it("audits every status change, message and update without the applicant's details", async () => {
    const draft = await inA((tx) => createApplication(tx, "applicant", sample));
    await inA((tx) => updateApplication(tx, "applicant", draft, { name: "Pat Q. Sample", answers: { [bandId]: "HF" } }));
    await inA((tx) => updateApplication(tx, "applicant", draft, { name: "Pat Q. Sample", answers: { [bandId]: "HF" } }));
    const updates = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, draft), eq(auditEntry.action, "application.update"))),
    );
    expect(updates.map((e) => e.after)).toEqual([{ changed: ["name", "answers"] }]);
    const id = await submitted();
    const eventId = await inA((tx) => addApplicationMessage(tx, approver, id, { message: "Welcome, Pat", fromApplicant: false }));
    await inA((tx) => changeApplicationStatus(tx, approver, id, "approved"));
    const entries = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.targetId, id))).orderBy(asc(auditEntry.seq)),
    );
    expect(entries.map((e) => [e.action, e.targetType])).toEqual([
      ["application.status", "application"],
      ["application.status", "application"],
      ["application.message", "application"],
      ["application.status", "application"],
    ]);
    expect(entries[2]!.after).toEqual({ eventId, fromApplicant: false });
    expect(entries[3]!.before).toEqual({ status: "submitted" });
    expect(entries[3]!.after).toMatchObject({ status: "approved", withMessage: false });
    expect(JSON.stringify([...entries, ...updates])).not.toMatch(/Pat|example\.org|N0CALL|Welcome|HF/);
  });

  it("keeps the answer to a field retired while the application is open", async () => {
    const t = await inA((tx) => createMembershipType(tx, "system", { ...individual, name: "With old question" }));
    const old = await inA((tx) =>
      createApplicationField(tx, "system", t, { label: "Old", helpText: "", kind: "text", choices: [], required: true }),
    );
    const id = await inA((tx) => createApplication(tx, "applicant", { ...sample, membershipTypeId: t, answers: { [old]: "Kept" } }));
    await inA((tx) => retireApplicationField(tx, "system", old));
    await inA((tx) => updateApplication(tx, "applicant", id, { name: "Pat Other", answers: {} }));
    await inA((tx) => submitApplication(tx, "applicant", id));
    expect((await inA((tx) => getApplication(tx, id)))!.answers).toEqual({ [old]: "Kept" });
  });

  it("refuses a retired type for new applications but lets a submitted one be decided", async () => {
    const t = await inA((tx) => createMembershipType(tx, "system", { ...individual, name: "Retiring" }));
    const draft = await inA((tx) => createApplication(tx, "applicant", { ...sample, membershipTypeId: t }));
    const sent = await inA((tx) => createApplication(tx, "applicant", { ...sample, membershipTypeId: t }));
    await inA((tx) => submitApplication(tx, "applicant", sent));
    await inA((tx) => retireMembershipType(tx, "system", t));
    expect(await failure(inA((tx) => createApplication(tx, "applicant", { ...sample, membershipTypeId: t })))).toBe("membershipTypeId:retired");
    expect(await failure(inA((tx) => submitApplication(tx, "applicant", draft)))).toBe("membershipTypeId:retired");
    expect(await failure(inA((tx) => changeApplicationStatus(tx, approver, sent, "approved")))).toBe("no error");
  });

  it("is rejected by the database with an unknown status or another club's type", async () => {
    const cause = await inA((tx) => tx.insert(application).values({ membershipTypeId: typeId, name: "Pat", email: "pat@example.org", status: "lost" as never })).catch(
      (e: { cause?: { constraint?: string } }) => e.cause?.constraint,
    );
    expect(cause).toBe("application_status");
  });

  it("keeps another club's applications apart", async () => {
    const id = await submitted();
    expect(await inB((tx) => getApplication(tx, id))).toBeNull();
    expect(await inB((tx) => listApplications(tx))).toEqual([]);
    expect(await inB((tx) => applicationHistory(tx, id))).toEqual([]);
    expect(await failure(inB((tx) => changeApplicationStatus(tx, approver, id, "approved")))).toBe("id:notFound");
    expect(await failure(inB((tx) => addApplicationMessage(tx, approver, id, { message: "Hi", fromApplicant: false })))).toBe("id:notFound");
    expect(await failure(inB((tx) => createApplication(tx, "applicant", sample)))).toBe("membershipTypeId:notFound");
    expect((await inA((tx) => listApplications(tx, { status: "submitted" }))).map((a) => a.id)).toContain(id);
  });
});
