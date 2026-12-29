import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { application, auditEntry, club, household, payment, householdMember, membershipTerm, membershipType, person, role, rolePermission, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { recordEvent, type ProviderEvent } from "@/lib/payments";
import { writeSetting } from "@/lib/settings";
import { defaultRolePermissions, isPermission } from "@/lib/permissions";
import { clubDate } from "./terms.ts";
import {
  ApplicationError,
  applicationHistory,
  applicationPaidCents,
  approveApplication,
  changeApplicationStatus,
  createApplication,
  createMembershipType,
  getApplication,
  getMemberRecord,
  licenseClassCode,
  MembershipTypeError,
  retireMembershipType,
  routeApplication,
  submitApplication,
  updateMembershipType,
  type MembershipTypeInput,
} from ".";

// Sample data only. Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const approver = randomUUID();
let n = 0;

const base: MembershipTypeInput = {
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
    (error: unknown) => (error instanceof ApplicationError || error instanceof MembershipTypeError ? `${error.field}:${error.code}` : String(error)),
  );

const newType = (input: Partial<MembershipTypeInput>) => inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}`, ...input }));

async function submitted(typeId: string, details: { callSign?: string | null; licenseClass?: string | null } = {}): Promise<string> {
  const id = await inA((tx) =>
    createApplication(tx, "applicant", {
      membershipTypeId: typeId,
      name: "Pat Sample",
      email: "pat@example.org",
      callSign: details.callSign === undefined ? `N${++n}CALL` : details.callSign,
      licenseClass: details.licenseClass === undefined ? "General" : details.licenseClass,
      licenseExpiresOn: "2035-06-30",
    }),
  );
  await inA((tx) => submitApplication(tx, "applicant", id));
  return id;
}

const paymentFor = (applicationId: string, grossCents: number): ProviderEvent => ({
  kind: "payment",
  eventId: `evt_${randomUUID()}`,
  type: "checkout.completed",
  providerPaymentId: `pay_${randomUUID()}`,
  grossCents,
  feeCents: 0,
  currency: "USD",
  paidAt: new Date(),
  payerPersonId: null,
  purposeType: "application",
  purposeId: applicationId,
});

const statusOf = async (id: string) => (await inA((tx) => getApplication(tx, id)))!.status;

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  // Fourteen hours ahead of UTC, so the club's date differs from UTC's for most of the day.
  await inA((tx) => writeSetting(tx, clubA, "club.timeZone", "Pacific/Kiritimati"));
});

const peopleCount = async () => (await inA((tx) => tx.select({ id: person.id }).from(person))).length;

describe("approval mode", () => {
  it("is manual unless set, can be automatic and rejects anything else", async () => {
    const manual = await newType({});
    const automatic = await newType({ approvalMode: "automatic" });
    const read = (id: string) => inA((tx) => tx.select({ mode: membershipType.approvalMode }).from(membershipType).where(eq(membershipType.id, id)));
    expect(await read(manual)).toEqual([{ mode: "manual" }]);
    expect(await read(automatic)).toEqual([{ mode: "automatic" }]);
    expect(await failure(newType({ approvalMode: "sometimes" as never }))).toBe("approvalMode:unknown");
    await inA((tx) => updateMembershipType(tx, "system", manual, { approvalMode: "automatic" }));
    expect(await read(manual)).toEqual([{ mode: "automatic" }]);
    await inA((tx) => updateMembershipType(tx, "system", manual, { ...base, name: `Type ${++n}` }));
    expect(await read(manual)).toEqual([{ mode: "automatic" }]);
    expect(await failure(inA((tx) => updateMembershipType(tx, "system", manual, { approvalMode: "never" as never })))).toBe("approvalMode:unknown");
    const sqlState = await inA((tx) => tx.update(membershipType).set({ approvalMode: "x" as never }).where(eq(membershipType.id, manual))).then(
      () => "no error",
      (error: { cause?: { code?: string } }) => error.cause?.code,
    );
    expect(sqlState).toBe("23514");
  });
});

describe("membership.approve", () => {
  it("is a permission the administrator and membership manager roles hold by default", () => {
    expect(isPermission("membership.approve")).toBe(true);
    expect(defaultRolePermissions.administrator).toContain("membership.approve");
    expect(defaultRolePermissions.membershipManager).toContain("membership.approve");
    expect(defaultRolePermissions.treasurer).not.toContain("membership.approve");
  });

  it("is given to existing clubs' default roles by the migration", async () => {
    const sql = await readFile("drizzle/0019_approvals.sql", "utf8");
    const grant = sql.split("--> statement-breakpoint").at(-1)!;
    await withClub(clubB, async (tx) => {
      const [manager] = await tx.insert(role).values({ clubId: clubB, key: "membershipManager" }).returning({ id: role.id });
      const [member] = await tx.insert(role).values({ clubId: clubB, key: "member" }).returning({ id: role.id });
      await tx.insert(rolePermission).values({ clubId: clubB, roleId: manager!.id, permission: "membership.manage" });
      await tx.execute(grant);
      const held = await tx.select().from(rolePermission).where(eq(rolePermission.permission, "membership.approve"));
      expect(held.map((row) => row.roleId)).toEqual([manager!.id]);
      expect(held.map((row) => row.roleId)).not.toContain(member!.id);
    });
  });
});

describe("applicationPaidCents", () => {
  it("adds the application's payments and takes off their refunds", async () => {
    const typeId = await newType({ priceCents: 5000 });
    const id = await submitted(typeId);
    expect(await inA((tx) => applicationPaidCents(tx, id))).toBe(0);
    const first = paymentFor(id, 3000);
    await inA((tx) => recordEvent(tx, "test", first));
    await inA((tx) => recordEvent(tx, "test", paymentFor(randomUUID(), 900)));
    await inA((tx) =>
      recordEvent(tx, "test", {
        kind: "refund",
        eventId: `evt_${randomUUID()}`,
        type: "refund",
        providerPaymentId: (first as { providerPaymentId: string }).providerPaymentId,
        providerRefundId: `re_${randomUUID()}`,
        amountCents: 1000,
        feeReturnedCents: 0,
        refundedAt: new Date(),
      }),
    );
    expect(await inA((tx) => applicationPaidCents(tx, id))).toBe(2000);
    expect(await withClub(clubB, (tx) => applicationPaidCents(tx, id))).toBe(0);
  });
});

describe("routeApplication", () => {
  it("waits for payment, then goes to an approver for a manual type", async () => {
    const id = await submitted(await newType({}));
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("waiting_for_payment");
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("waiting_for_payment");
    await inA((tx) => recordEvent(tx, "test", paymentFor(id, 2400)));
    expect(await statusOf(id)).toBe("waiting_for_approval");
    const moves = (await inA((tx) => applicationHistory(tx, id))).map((event) => event.toStatus);
    expect(moves).toEqual(["draft", "submitted", "waiting_for_payment", "waiting_for_approval"]);
  });

  it("sends a free application straight to an approver, and approves it for an automatic type", async () => {
    const free = await submitted(await newType({ priceCents: 0 }));
    expect(await inA((tx) => routeApplication(tx, "applicant", free))).toBe("waiting_for_approval");
    const automatic = await submitted(await newType({ priceCents: 0, approvalMode: "automatic" }));
    expect(await inA((tx) => routeApplication(tx, "applicant", automatic))).toBe("approved");
    expect((await inA((tx) => getApplication(tx, automatic)))!.personId).toBeTruthy();
  });

  it("approves a paid application of an automatic type when the payment arrives", async () => {
    const id = await submitted(await newType({ approvalMode: "automatic" }));
    await inA((tx) => routeApplication(tx, "applicant", id));
    await inA((tx) => recordEvent(tx, "test", paymentFor(id, 1200)));
    expect(await statusOf(id)).toBe("waiting_for_payment");
    await inA((tx) => recordEvent(tx, "test", paymentFor(id, 1200)));
    expect(await statusOf(id)).toBe("approved");
  });

  it("leaves an automatic application for an approver when its call sign is on file", async () => {
    const typeId = await newType({ priceCents: 0, approvalMode: "automatic" });
    const first = await submitted(typeId, { callSign: "N0DUP" });
    await inA((tx) => routeApplication(tx, "applicant", first));
    const second = await submitted(typeId, { callSign: "N0DUP" });
    expect(await inA((tx) => routeApplication(tx, "applicant", second))).toBe("waiting_for_approval");
    const people = await inA((tx) => tx.select().from(application).where(eq(application.id, second)));
    expect(people[0]!.personId).toBeNull();
  });

  it("leaves an automatic application of a retired type for an approver", async () => {
    const typeId = await newType({ priceCents: 0, approvalMode: "automatic" });
    const id = await submitted(typeId);
    await inA((tx) => retireMembershipType(tx, "system", typeId));
    const before = await peopleCount();
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("waiting_for_approval");
    expect(await peopleCount()).toBe(before);
  });

  it("stores a payment naming no application of the club and moves nothing", async () => {
    for (const purposeId of [randomUUID(), "not-an-id"]) {
      const event = paymentFor(purposeId, 500);
      expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("recorded");
      const id = (event as { providerPaymentId: string }).providerPaymentId;
      expect(await inA((tx) => tx.select().from(payment).where(eq(payment.providerPaymentId, id)))).toHaveLength(1);
    }
  });

  it("lets approvers hear again when an application comes back to them with the applicant's answer", async () => {
    const id = await submitted(await newType({ priceCents: 0 }));
    await inA((tx) => routeApplication(tx, "applicant", id));
    await inA((tx) => tx.update(application).set({ approversNotifiedAt: new Date() }).where(eq(application.id, id)));
    await inA((tx) => changeApplicationStatus(tx, approver, id, "needs_information", { message: "Which bands?" }));
    await inA((tx) => submitApplication(tx, "applicant", id, { message: "HF" }));
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("waiting_for_approval");
    expect((await inA((tx) => getApplication(tx, id)))!.approversNotifiedAt).toBeNull();
  });

  it("leaves other statuses alone", async () => {
    const id = await submitted(await newType({ priceCents: 0 }));
    await inA((tx) => changeApplicationStatus(tx, approver, id, "needs_information", { message: "Which bands?" }));
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("needs_information");
  });
});

describe("approveApplication", () => {
  it("creates the person, member record, household and an active term, and audits each", async () => {
    const typeId = await newType({ householdAllowed: true, termMonths: 12 });
    const id = await submitted(typeId, { callSign: "N0APP", licenseClass: "Amateur Extra" });
    const personId = await inA((tx) => approveApplication(tx, approver, id, { message: "Welcome" }));
    const app = (await inA((tx) => getApplication(tx, id)))!;
    expect(app).toMatchObject({ status: "approved", personId });
    expect(app.decidedAt).toBeInstanceOf(Date);
    const [created] = await inA((tx) => tx.select().from(person).where(eq(person.id, personId)));
    expect(created).toMatchObject({ name: "Pat Sample", email: "pat@example.org" });
    expect(await inA((tx) => getMemberRecord(tx, personId))).toMatchObject({ callSign: "N0APP", licenseClass: "E", licenseExpiresOn: "2035-06-30" });
    const homes = await inA((tx) =>
      tx.select().from(householdMember).innerJoin(household, eq(household.id, householdMember.householdId)).where(eq(householdMember.personId, personId)),
    );
    expect(homes).toHaveLength(1);
    expect(homes[0]!.household.membershipTypeId).toBe(typeId);
    const terms = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, personId)));
    expect(terms).toHaveLength(1);
    expect(terms[0]).toMatchObject({ status: "active", membershipTypeId: typeId, startDate: clubDate(new Date(), "Pacific/Kiritimati") });
    const actions = await inA((tx) =>
      tx.select({ action: auditEntry.action, actor: auditEntry.actor }).from(auditEntry).where(and(eq(auditEntry.clubId, clubA), eq(auditEntry.actor, approver))),
    );
    for (const action of ["application.status", "person.create", "memberRecord.update", "household.create", "membershipTerm.create"]) {
      expect(actions.map((entry) => entry.action)).toContain(action);
    }
    const last = (await inA((tx) => applicationHistory(tx, id))).at(-1)!;
    expect(last).toMatchObject({ toStatus: "approved", message: "Welcome", actor: approver, fromApplicant: false });
  });

  it("creates no household for a type without households and no record without license details", async () => {
    const id = await submitted(await newType({}), { callSign: null, licenseClass: "Something else" });
    const personId = await inA((tx) => approveApplication(tx, approver, id));
    expect(await inA((tx) => tx.select().from(householdMember).where(eq(householdMember.personId, personId)))).toEqual([]);
    expect(await inA((tx) => getMemberRecord(tx, personId))).toMatchObject({ callSign: null, licenseClass: null, licenseExpiresOn: "2035-06-30" });
    const audited = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "application.update"))).orderBy(auditEntry.seq));
    expect(audited.at(-1)!.after).toEqual({ changed: ["personId"], personId });
  });

  it("refuses a call sign on file, a retired type and a decided application, changing nothing", async () => {
    const typeId = await newType({});
    const first = await submitted(typeId, { callSign: "N0TWO" });
    await inA((tx) => approveApplication(tx, approver, first));
    const second = await submitted(typeId, { callSign: "N0TWO" });
    const before = await peopleCount();
    const terms = (await inA((tx) => tx.select().from(membershipTerm))).length;
    expect(await failure(inA((tx) => approveApplication(tx, approver, second)))).toBe("callSign:taken");
    expect(await statusOf(second)).toBe("submitted");
    expect(await failure(inA((tx) => approveApplication(tx, approver, first)))).toBe("status:notAllowed");
    const retiring = await newType({});
    const third = await submitted(retiring);
    await inA((tx) => retireMembershipType(tx, "system", retiring));
    expect(await failure(inA((tx) => approveApplication(tx, approver, third)))).toBe("membershipTypeId:retired");
    expect(await statusOf(third)).toBe("submitted");
    expect(await failure(withClub(clubB, (tx) => approveApplication(tx, approver, third)))).toBe("id:notFound");
    expect(await peopleCount()).toBe(before);
    expect((await inA((tx) => tx.select().from(membershipTerm))).length).toBe(terms);
  });
});

describe("licenseClassCode", () => {
  it("reads FCC class codes and names", () => {
    expect(["T", "g", "Amateur Extra", "extra", "Technician Plus", " Novice ", "Advanced"].map(licenseClassCode)).toEqual(["T", "G", "E", "E", "P", "N", "A"]);
    expect([null, "", "Expert"].map(licenseClassCode)).toEqual([null, null, null]);
  });
});
