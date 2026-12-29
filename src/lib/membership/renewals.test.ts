import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, membershipTerm, payment, person, renewalNotice, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { recordEvent, type ProviderEvent } from "@/lib/payments";
import { readSetting, setSetting } from "@/lib/settings";
import { clubDate, createMembershipTerm, createMembershipType, listMembershipTerms, retireMembershipType } from ".";
import { renewTerm, updateTermStatuses } from "./renewals.ts";

// Sample data only.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
let typeId = "";

async function member(joinDate: string, clubId = clubA, type = typeId): Promise<{ personId: string; termId: string }> {
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name: "Pat Sample", email: "pat@example.org" }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: type, joinDate, status: "active" });
    return { personId: row!.id, termId };
  });
}

const statusOf = async (id: string, clubId = clubA) =>
  (await withClub(clubId, (tx) => tx.select({ status: membershipTerm.status }).from(membershipTerm).where(eq(membershipTerm.id, id))))[0]?.status;

const renewalPayment = (termId: string, grossCents: number): ProviderEvent => ({
  kind: "payment",
  eventId: `evt_${randomUUID()}`,
  type: "checkout.completed",
  providerPaymentId: `pay_${randomUUID()}`,
  grossCents,
  feeCents: 0,
  currency: "USD",
  paidAt: new Date(),
  payerPersonId: null,
  purposeType: "renewal",
  purposeId: termId,
});

const anniversaryType = (clubId: string, name: string) =>
  withClub(clubId, (tx) =>
    createMembershipType(tx, "system", {
      name,
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  typeId = await anniversaryType(clubA, "Individual");
});

describe("renewal settings", () => {
  it("default to 30, 14 and 3 days, a 30-day grace period and no lapse text", async () => {
    const read = (key: "renewals.reminderDays" | "renewals.graceDays" | "renewals.lapseNotice") =>
      inA((tx) => readSetting(tx, clubA, key));
    expect(await read("renewals.reminderDays")).toEqual([30, 14, 3]);
    expect(await read("renewals.graceDays")).toBe(30);
    expect(await read("renewals.lapseNotice")).toBe("");
  });

  it.each([[[]], [[14, 30]], [[30, 30]], [[0]], [[366]], [[1.5]], [[60, 50, 40, 30, 20, 10, 5]]])("rejects reminder days %j", async (days) => {
    await expect(setSetting(clubB, "renewals.reminderDays", days)).rejects.toThrow();
  });

  it("rejects a grace period out of range and a lapse notice over 2,000 characters", async () => {
    await expect(setSetting(clubB, "renewals.graceDays", -1)).rejects.toThrow();
    await expect(setSetting(clubB, "renewals.graceDays", 366)).rejects.toThrow();
    await expect(setSetting(clubB, "renewals.lapseNotice", "x".repeat(2001))).rejects.toThrow();
    await expect(setSetting(clubB, "renewals.graceDays", 0)).resolves.toBeUndefined();
  });
});

describe("renewal_notice", () => {
  it("allows one reminder per interval and one lapse notice per term", async () => {
    const { termId } = await member("2027-01-01");
    const add = (kind: "reminder" | "lapse", daysBefore: number | null) =>
      inA((tx) => tx.insert(renewalNotice).values({ clubId: clubA, membershipTermId: termId, kind, daysBefore }));
    await add("reminder", 30);
    await add("reminder", 14);
    await add("lapse", null);
    await expect(add("reminder", 30)).rejects.toThrow();
    await expect(add("lapse", null)).rejects.toThrow();
    await expect(add("reminder", null)).rejects.toThrow();
    await expect(add("lapse", 3)).rejects.toThrow();
    await expect(add("reminder", 0)).rejects.toThrow();
    // @ts-expect-error: an unknown kind doesn't type-check
    await expect(add("later", 3)).rejects.toThrow();
  });

  it("refuses a term from another club", async () => {
    const { termId } = await member("2027-01-01");
    await expect(withClub(clubB, (tx) => tx.insert(renewalNotice).values({ clubId: clubB, membershipTermId: termId, kind: "lapse" }))).rejects.toThrow();
  });
});

describe("updateTermStatuses", () => {
  it("moves a term to grace the day after expiry and to lapsed after the grace period, once", async () => {
    // Joined 2027-01-01: expires 2027-12-31; grace (30 days) runs to 2028-01-30.
    const { termId } = await member("2027-01-01");
    expect(await inA((tx) => updateTermStatuses(tx, "2027-12-31"))).not.toContain(termId);
    expect(await statusOf(termId)).toBe("active");
    await inA((tx) => updateTermStatuses(tx, "2028-01-01"));
    expect(await statusOf(termId)).toBe("grace");
    await inA((tx) => updateTermStatuses(tx, "2028-01-30"));
    expect(await statusOf(termId)).toBe("grace");
    expect(await inA((tx) => updateTermStatuses(tx, "2028-01-31"))).toContain(termId);
    expect(await statusOf(termId)).toBe("lapsed");
    expect(await inA((tx) => updateTermStatuses(tx, "2028-01-31"))).not.toContain(termId);
    const audits = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, termId), eq(auditEntry.action, "membershipTerm.status"))).orderBy(asc(auditEntry.seq)),
    );
    expect(audits.map((a) => [a.actor, a.after])).toEqual([
      ["system", { status: "grace" }],
      ["system", { status: "lapsed" }],
    ]);
  });

  it("lapses straight from active when the job didn't run during the grace period", async () => {
    const { termId } = await member("2027-02-01");
    expect(await inA((tx) => updateTermStatuses(tx, "2028-06-01"))).toContain(termId);
    expect(await statusOf(termId)).toBe("lapsed");
  });

  it("lapses the day after expiry with no grace period", async () => {
    const { termId } = await member("2027-03-01", clubB, await anniversaryType(clubB, "No grace"));
    await setSetting(clubB, "renewals.graceDays", 0);
    expect(await withClub(clubB, (tx) => updateTermStatuses(tx, "2028-03-01"))).toContain(termId);
    expect(await statusOf(termId, clubB)).toBe("lapsed");
  });

  it("leaves alone a renewed term, a term that never expires and another club's terms", async () => {
    const renewedTerm = await member("2027-04-01");
    await inA((tx) => createMembershipTerm(tx, "system", { personId: renewedTerm.personId, membershipTypeId: typeId, joinDate: "2028-04-01" }));
    const life = await inA((tx) =>
      createMembershipType(tx, "system", { name: "Life", priceCents: 0, termMonths: null, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false }),
    );
    const lifeTerm = await member("2000-01-01", clubA, life);
    const other = await member("2027-04-01", clubB, await anniversaryType(clubB, "Other"));
    await inA((tx) => updateTermStatuses(tx, "2029-01-01"));
    expect(await statusOf(renewedTerm.termId)).toBe("active");
    expect(await statusOf(lifeTerm.termId)).toBe("active");
    expect(await statusOf(other.termId, clubB)).toBe("active");
  });
});

describe("renewal payments", () => {
  it("create the next term from the day after expiry and stop the term lapsing", async () => {
    const { personId, termId } = await member("2027-05-01");
    expect(await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 2500)))).toBe("recorded");
    const terms = await inA((tx) => listMembershipTerms(tx, personId));
    expect(terms.map((t) => [t.startDate, t.endDate, t.status, t.priceCents])).toEqual([
      ["2028-05-01", "2029-04-30", "active", 2500],
      ["2027-05-01", "2028-04-30", "active", 2500],
    ]);
    await inA((tx) => updateTermStatuses(tx, "2028-07-01"));
    expect(await statusOf(termId)).toBe("active");
    const [created] = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, terms[0]!.id), eq(auditEntry.action, "membershipTerm.create"))));
    expect(created?.actor).toBe("payments:test");
  });

  it("move a term in grace back to active", async () => {
    const { personId, termId } = await member("2027-06-01");
    await inA((tx) => updateTermStatuses(tx, "2028-06-05"));
    expect(await statusOf(termId)).toBe("grace");
    await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 2500)));
    expect(await statusOf(termId)).toBe("active");
    expect((await inA((tx) => listMembershipTerms(tx, personId)))[0]?.startDate).toBe("2028-06-01");
    const audits = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, termId), eq(auditEntry.action, "membershipTerm.status"))).orderBy(asc(auditEntry.seq)),
    );
    expect(audits.map((a) => [a.actor, a.after])).toEqual([
      ["system", { status: "grace" }],
      ["payments:test", { status: "active" }],
    ]);
  });

  it("start a lapsed term's renewal on the club's date", async () => {
    const { personId, termId } = await member("2025-01-01");
    await inA((tx) => updateTermStatuses(tx, "2026-06-01"));
    const timeZone = await inA((tx) => readSetting(tx, clubA, "club.timeZone"));
    const before = clubDate(new Date(), timeZone);
    await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 2500)));
    const after = clubDate(new Date(), timeZone);
    expect(await statusOf(termId)).toBe("lapsed");
    expect([before, after]).toContain((await inA((tx) => listMembershipTerms(tx, personId)))[0]?.startDate);
  });

  it("renew once: a replayed webhook and a second payment create no second term", async () => {
    const { personId, termId } = await member("2027-07-01");
    const first = renewalPayment(termId, 2500);
    await inA((tx) => recordEvent(tx, "test", first));
    expect(await inA((tx) => recordEvent(tx, "test", first))).toBe("duplicate");
    expect(await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 2500)))).toBe("recorded");
    expect(await inA((tx) => listMembershipTerms(tx, personId))).toHaveLength(2);
    expect(await inA((tx) => renewTerm(tx, "system", termId))).toBeNull();
  });

  it("renew once when two payments arrive at the same moment", async () => {
    const { personId, termId } = await member("2027-07-15");
    // The second payment starts while the first holds its locks, and waits for it to commit.
    let second: Promise<unknown> = Promise.resolve();
    await inA(async (tx) => {
      await recordEvent(tx, "test", renewalPayment(termId, 2500));
      second = inA((other) => recordEvent(other, "test", renewalPayment(termId, 2500)));
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await second).toBe("recorded");
    expect(await inA((tx) => listMembershipTerms(tx, personId))).toHaveLength(2);
  });

  it("are never undone by a daily run at the same moment", async () => {
    const { personId, termId } = await member("2027-07-20");
    // 2028-07-25 is in the grace period: run first, the job moves the term to grace and the payment
    // brings it back; run second, it finds the term renewed. Either way the term ends active.
    let run: Promise<unknown> = Promise.resolve();
    await inA(async (tx) => {
      await recordEvent(tx, "test", renewalPayment(termId, 2500));
      run = inA((other) => updateTermStatuses(other, "2028-07-25"));
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await run;
    expect(await inA((tx) => listMembershipTerms(tx, personId))).toHaveLength(2);
    expect(await statusOf(termId)).toBe("active");
  });

  it("renew nothing for a short payment until the rest arrives", async () => {
    const { personId, termId } = await member("2027-08-01");
    await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 1000)));
    expect(await inA((tx) => listMembershipTerms(tx, personId))).toHaveLength(1);
    await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 1500)));
    expect(await inA((tx) => listMembershipTerms(tx, personId))).toHaveLength(2);
  });

  it("are still recorded for an unknown term, another club's term or a retired type", async () => {
    const retired = await anniversaryType(clubA, "Retired soon");
    const onRetired = await member("2027-09-01", clubA, retired);
    await inA((tx) => retireMembershipType(tx, "system", retired));
    const other = await member("2027-09-01", clubB, await anniversaryType(clubB, "Elsewhere"));
    for (const id of [randomUUID(), "not-a-term", other.termId, onRetired.termId]) {
      expect(await inA((tx) => recordEvent(tx, "test", renewalPayment(id, 2500)))).toBe("recorded");
    }
    expect(await inA((tx) => listMembershipTerms(tx, onRetired.personId))).toHaveLength(1);
    expect(await withClub(clubB, (tx) => listMembershipTerms(tx, other.personId))).toHaveLength(1);
    const stored = await inA((tx) => tx.select({ id: payment.id }).from(payment).where(eq(payment.purposeId, onRetired.termId)));
    expect(stored).toHaveLength(1);
  });
});
