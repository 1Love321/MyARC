import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import { club, payment, paymentEvent, payout, refund, withClub } from "./index.ts";

// Payment tables are append-only (P1-07, ADR 0008), also for the table owner. Sample data only;
// the rows stay after the run because they can't be deleted.
const clubId = randomUUID();
const paymentId = randomUUID();

async function asOwner(query: string): Promise<string> {
  const client = await getPool().connect();
  try {
    await client.query(query);
    return "no error";
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Club" });
    await tx.insert(payment).values({ id: paymentId, provider: "test", providerPaymentId: "pay_1", purposeType: "dues", grossCents: 100, feeCents: 3, netCents: 97, paidAt: new Date() });
    await tx.insert(refund).values({ paymentId, providerRefundId: "re_1", amountCents: 100, netCents: 100, refundedAt: new Date() });
    await tx.insert(payout).values({ provider: "test", providerPayoutId: "po_1", amountCents: 97, arrivedAt: new Date() });
    await tx.insert(paymentEvent).values({ provider: "test", providerEventId: "evt_1", eventType: "checkout.completed", outcome: "recorded" });
  });
  return closeDb;
});

describe("payment tables", () => {
  it.each(["payment", "refund", "payout", "payment_event"])("%s rejects UPDATE, DELETE and TRUNCATE, also for the owner", async (table) => {
    const where = `where club_id = '${clubId}'`;
    expect(await asOwner(`update ${table} set id = id ${where}`)).toBe("42501");
    expect(await asOwner(`delete from ${table} ${where}`)).toBe("42501");
    expect(await asOwner(`truncate ${table} cascade`)).toBe("42501");
  });

  it("refuses a refund over the payment's gross, even inserted directly", async () => {
    const code = await asOwner(
      `insert into refund (club_id, payment_id, provider_refund_id, amount_cents, net_cents, refunded_at) values ('${clubId}', '${paymentId}', 're_2', 1, 1, now())`,
    );
    expect(code).toBe("23514");
  });
});
