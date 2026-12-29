import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, payment, paymentEvent, payout, person, refund, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { PaymentRecordError, recordEvent, type ProviderEvent } from ".";

// Sample data only. Clubs and their rows stay after the run: payment rows are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const payer = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
let n = 0;
const uniq = (prefix: string) => `${prefix}_${randomUUID()}_${++n}`;

function paymentEventOf(overrides: Partial<Extract<ProviderEvent, { kind: "payment" }>> = {}): ProviderEvent {
  return {
    kind: "payment",
    eventId: uniq("evt"),
    type: "checkout.completed",
    providerPaymentId: uniq("pay"),
    grossCents: 3000,
    feeCents: 117,
    currency: "USD",
    paidAt: new Date("2026-12-01T15:00:00Z"),
    payerPersonId: payer,
    purposeType: "dues",
    purposeId: null,
    ...overrides,
  };
}

const refundOf = (providerPaymentId: string, amountCents: number, feeReturnedCents = 0): ProviderEvent => ({
  kind: "refund",
  eventId: uniq("evt"),
  type: "refund.completed",
  providerPaymentId,
  providerRefundId: uniq("re"),
  amountCents,
  feeReturnedCents,
  refundedAt: new Date("2026-12-02T15:00:00Z"),
});

const paymentsOf = (tx: ClubTransaction, providerPaymentId: string) =>
  tx.select().from(payment).where(eq(payment.providerPaymentId, providerPaymentId));

const sqlState = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: { code?: string; cause?: { code?: string } }) => error.cause?.code ?? error.code,
  );

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  await inA((tx) => tx.insert(person).values({ id: payer, clubId: clubA, name: "N0CALL Sample", email: "n0call@example.org" }));
});

describe("recordEvent", () => {
  it("stores a payment with gross, fee and net in cents, the payer and the purpose, and audits it", async () => {
    const event = paymentEventOf({ purposeType: "application", purposeId: "app-1" });
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("recorded");
    const [row] = await inA((tx) => paymentsOf(tx, (event as { providerPaymentId: string }).providerPaymentId));
    expect(row).toMatchObject({ provider: "test", grossCents: 3000, feeCents: 117, netCents: 2883, currency: "USD", payerPersonId: payer, purposeType: "application", purposeId: "app-1" });
    const audits = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, row!.id)));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actor: "payments:test", action: "payment.recorded", after: { provider: "test", grossCents: 3000, feeCents: 117, netCents: 2883 } });
  });

  it("ignores a replayed event: one payment and one event row", async () => {
    const event = paymentEventOf();
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("recorded");
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("duplicate");
    const id = (event as { providerPaymentId: string }).providerPaymentId;
    expect(await inA((tx) => paymentsOf(tx, id))).toHaveLength(1);
    const events = await inA((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.eventId)));
    expect(events).toHaveLength(1);
  });

  it("handles the same event arriving twice at once", async () => {
    const event = paymentEventOf();
    const outcomes = await Promise.allSettled([inA((tx) => recordEvent(tx, "test", event)), inA((tx) => recordEvent(tx, "test", event))]);
    expect(outcomes.filter((o) => o.status === "fulfilled" && o.value === "recorded")).toHaveLength(1);
    expect(await inA((tx) => paymentsOf(tx, (event as { providerPaymentId: string }).providerPaymentId))).toHaveLength(1);
  });

  it("keeps one payment when two different events report it", async () => {
    const first = paymentEventOf();
    const providerPaymentId = (first as { providerPaymentId: string }).providerPaymentId;
    expect(await inA((tx) => recordEvent(tx, "test", first))).toBe("recorded");
    expect(await inA((tx) => recordEvent(tx, "test", paymentEventOf({ providerPaymentId })))).toBe("duplicate");
    expect(await inA((tx) => paymentsOf(tx, providerPaymentId))).toHaveLength(1);
  });

  it("records an event it has nothing to store as ignored", async () => {
    const event: ProviderEvent = { kind: "ignored", eventId: uniq("evt"), type: "customer.updated" };
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("ignored");
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("duplicate");
  });

  it("stores partial refunds against the payment and rejects refunds over the gross", async () => {
    const paid = paymentEventOf();
    const id = (paid as { providerPaymentId: string }).providerPaymentId;
    await inA((tx) => recordEvent(tx, "test", paid));
    expect(await inA((tx) => recordEvent(tx, "test", refundOf(id, 1000, 39)))).toBe("recorded");
    expect(await inA((tx) => recordEvent(tx, "test", refundOf(id, 1500)))).toBe("recorded");
    expect(await sqlState(inA((tx) => recordEvent(tx, "test", refundOf(id, 501))))).toBe("23514");
    const [row] = await inA((tx) => paymentsOf(tx, id));
    const refunds = await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, row!.id)));
    expect(refunds.map((r) => [r.amountCents, r.feeReturnedCents, r.netCents]).sort()).toEqual([[1000, 39, 961], [1500, 0, 1500]]);
  });

  it("treats a second event for a full refund already stored as a duplicate", async () => {
    const paid = paymentEventOf();
    const id = (paid as { providerPaymentId: string }).providerPaymentId;
    await inA((tx) => recordEvent(tx, "test", paid));
    const full = refundOf(id, 3000);
    expect(await inA((tx) => recordEvent(tx, "test", full))).toBe("recorded");
    expect(await inA((tx) => recordEvent(tx, "test", { ...full, eventId: uniq("evt"), type: "refund.updated" }))).toBe("duplicate");
    const copy = { ...refundOf(id, 1), providerRefundId: (full as { providerRefundId: string }).providerRefundId };
    const outcomes = await Promise.all([inA((tx) => recordEvent(tx, "test", copy)), inA((tx) => recordEvent(tx, "test", { ...copy, eventId: uniq("evt") }))]);
    expect(outcomes).toEqual(["duplicate", "duplicate"]);
  });

  it("fails a refund for a payment that wasn't recorded, and stores nothing", async () => {
    const event = refundOf(uniq("pay"), 100);
    await expect(inA((tx) => recordEvent(tx, "test", event))).rejects.toThrow(PaymentRecordError);
    expect(await inA((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.eventId)))).toHaveLength(0);
  });

  it("stores a payout once", async () => {
    const event: ProviderEvent = { kind: "payout", eventId: uniq("evt"), type: "payout.paid", providerPayoutId: uniq("po"), amountCents: 2883, currency: "USD", arrivedAt: new Date("2026-12-03T00:00:00Z") };
    expect(await inA((tx) => recordEvent(tx, "test", event))).toBe("recorded");
    expect(await inA((tx) => recordEvent(tx, "test", { ...event, eventId: uniq("evt") }))).toBe("duplicate");
    const rows = await inA((tx) => tx.select().from(payout).where(eq(payout.providerPayoutId, (event as { providerPayoutId: string }).providerPayoutId)));
    expect(rows).toMatchObject([{ provider: "test", amountCents: 2883, currency: "USD", arrivedAt: new Date("2026-12-03T00:00:00Z") }]);
  });

  it("refuses amounts that aren't whole cents and an unknown payer", async () => {
    await expect(inA((tx) => recordEvent(tx, "test", paymentEventOf({ grossCents: 10.5 })))).rejects.toThrow();
    await expect(inA((tx) => recordEvent(tx, "Bad Name", paymentEventOf()))).rejects.toThrow(PaymentRecordError);
    expect(await sqlState(inA((tx) => recordEvent(tx, "test", paymentEventOf({ payerPersonId: randomUUID() }))))).toBe("23503");
  });
});

describe("payment tables", () => {
  it("keep one club's rows from another club", async () => {
    const event = paymentEventOf();
    await inA((tx) => recordEvent(tx, "test", event));
    const id = (event as { providerPaymentId: string }).providerPaymentId;
    await inA((tx) => recordEvent(tx, "test", refundOf(id, 100)));
    await inA((tx) => recordEvent(tx, "test", { kind: "payout", eventId: uniq("evt"), type: "payout.paid", providerPayoutId: uniq("po"), amountCents: 1, currency: "USD", arrivedAt: new Date() }));
    for (const table of [payment, refund, payout, paymentEvent]) {
      expect(await inA((tx) => tx.select().from(table))).not.toHaveLength(0);
      expect(await withClub(clubB, (tx) => tx.select().from(table))).toHaveLength(0);
    }
    // A payer from another club is refused.
    expect(await sqlState(withClub(clubB, (tx) => recordEvent(tx, "test", paymentEventOf())))).toBe("23503");
  });

  it("reject a payment whose net isn't gross minus fee", async () => {
    const insert = (values: { grossCents: number; feeCents: number; netCents: number }) =>
      sqlState(inA((tx) => tx.insert(payment).values({ provider: "test", providerPaymentId: uniq("pay"), purposeType: "dues", paidAt: new Date(), ...values })));
    expect(await insert({ grossCents: 100, feeCents: 10, netCents: 100 })).toBe("23514");
    expect(await insert({ grossCents: 0, feeCents: 0, netCents: 0 })).toBe("23514");
    expect(await insert({ grossCents: 100, feeCents: -1, netCents: 101 })).toBe("23514");
  });

});
