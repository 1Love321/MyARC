import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { club, payment, paymentEvent, payout, person, refund, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handleWebhook } from ".";
import { setSquareBaseUrlForTests, SQUARE_SIGNATURE_HEADER, squareProvider } from "./square.ts";

// Sample data only. Square is a local HTTP server standing in for connect.squareup.com: no live call.
// Webhook bodies are the fixtures in fixtures/square, signed the way Square signs them, for the
// club's default address.
const clubId = randomUUID();
const payer = randomUUID();
const credentials = { accessToken: "EAAAsample-access-token-0000000000000001", locationId: "LSAMPLE0LOCATION", webhookSignatureKey: "SAMPLE-signature-key-0001", environment: "sandbox" };
const webhookUrl = "http://localhost:3000/api/payments/square/webhook";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-square-"));
const options = { clubId: async () => clubId, providers: { square: squareProvider }, allow: () => true };

type Seen = { method: string; path: string; body: string; headers: IncomingMessage["headers"] };
let seen: Seen[] = [];
// What the stand-in holds: the fee a fetched payment has (null: none yet) and the order's metadata.
const defaults = { fetchedFee: 117 as number | null, metadata: { payerPersonId: payer, purposeType: "renewal", purposeId: "SAMPLE-renewal-1" } as Record<string, string> | null };
const api = { ...defaults };
let server: Server;

function answer(method: string, path: string, body: string): { status: number; body: unknown } {
  const paid = path.match(/^\/v2\/payments\/([^/]+)$/);
  if (method === "GET" && paid) {
    const fee = api.fetchedFee === null ? [] : [{ type: "INITIAL", amount_money: { amount: api.fetchedFee, currency: "USD" } }];
    return { status: 200, body: { payment: { id: paid[1], status: "COMPLETED", created_at: "2026-12-29T18:00:00Z", total_money: { amount: 3000, currency: "USD" }, processing_fee: fee, order_id: "SAMPLEorder0001" } } };
  }
  const order = path.match(/^\/v2\/orders\/([^/]+)$/);
  if (method === "GET" && order) return { status: 200, body: { order: { id: order[1], location_id: credentials.locationId, ...(api.metadata ? { metadata: api.metadata } : {}) } } };
  if (method === "POST" && path === "/v2/refunds") {
    const sent = JSON.parse(body) as { payment_id: string; amount_money: unknown };
    return { status: 200, body: { refund: { id: "SAMPLErefundNew", status: "PENDING", payment_id: sent.payment_id, amount_money: sent.amount_money } } };
  }
  return { status: 404, body: { errors: [{ code: "NOT_FOUND" }] } };
}

type Event = { event_id: string; data: { object: Record<string, Record<string, unknown>> } };
let run = 0;
/** A fixture with this test's own IDs, as the raw body Square would send. */
function fixture(name: string, edit: (event: Event) => void = () => {}): { body: string; event: Event } {
  const tag = `${randomUUID().slice(0, 8)}${++run}`;
  const event = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/square", `${name}.json`), "utf8").replaceAll("SAMPLE", `SAMPLE${tag}`)) as Event;
  edit(event);
  return { body: JSON.stringify(event), event };
}

const signed = (body: string) =>
  new Request(webhookUrl, { method: "POST", body, headers: { [SQUARE_SIGNATURE_HEADER]: createHmac("sha256", credentials.webhookSignatureKey).update(webhookUrl + body).digest("base64"), "content-type": "application/json" } });
const send = async (body: string) => (await handleWebhook(signed(body), "square", options)).status;
const inClub = <T,>(fn: Parameters<typeof withClub<T>>[1]) => withClub(clubId, fn);
const paymentsOf = (id: string) => inClub((tx) => tx.select().from(payment).where(eq(payment.providerPaymentId, id)));
const eventOf = (id: string) => inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, id)));

async function paid(): Promise<string> {
  const { body, event } = fixture("payment-updated");
  expect(await send(body)).toBe(200);
  return event.data.object.payment!.id as string;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString()));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://square.local").pathname;
      seen.push({ method: request.method ?? "", path, body: data, headers: request.headers });
      const result = answer(request.method ?? "", path, data);
      response.writeHead(result.status, { "content-type": "application/json" });
      response.end(JSON.stringify(result.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setSquareBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await inClub((tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
  await inClub((tx) => tx.insert(person).values({ id: payer, clubId, name: "N0CALL Sample", email: "n0call@example.org" }));
  await setSetting(clubId, "payments.credentials", { square: credentials });
});

beforeEach(() => {
  seen = [];
  Object.assign(api, defaults);
});

afterAll(async () => {
  setSquareBaseUrlForTests(undefined);
  await new Promise((done) => server.close(done));
  await inClub((tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("Square payments", () => {
  it("records a completed payment once, with Square's fee and the payer and purpose from the order", async () => {
    const { body, event } = fixture("payment-updated");
    const id = event.data.object.payment!.id as string;
    expect(await send(body)).toBe(200);
    expect(await paymentsOf(id)).toMatchObject([
      { provider: "square", grossCents: 3000, feeCents: 117, netCents: 2883, currency: "USD", payerPersonId: payer, purposeType: "renewal", purposeId: "SAMPLE-renewal-1", paidAt: new Date("2026-12-29T18:00:00Z") },
    ]);
    expect(seen.map((call) => call.path)).toEqual([expect.stringMatching(/^\/v2\/orders\/SAMPLE.*order0001$/)]);
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${credentials.accessToken}`);
    // A replay, and another event for the same payment, record nothing new.
    expect(await send(body)).toBe(200);
    const again = fixture("payment-updated", (e) => {
      e.data.object.payment!.id = id;
    });
    expect(await send(again.body)).toBe(200);
    expect(await paymentsOf(id)).toHaveLength(1);
    expect(await eventOf(event.event_id)).toHaveLength(1);
  });

  it("fetches a payment whose webhook has no fee yet, and answers 400 while the fetched one has none either", async () => {
    const noFee = (e: Event) => {
      delete e.data.object.payment!.processing_fee;
    };
    const first = fixture("payment-updated", noFee);
    api.fetchedFee = null;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await send(first.body)).toBe(400);
    warn.mockRestore();
    const id = first.event.data.object.payment!.id as string;
    expect(await paymentsOf(id)).toEqual([]);
    expect(await eventOf(first.event.event_id)).toEqual([]);
    api.fetchedFee = 90;
    expect(await send(first.body)).toBe(200);
    expect(await paymentsOf(id)).toMatchObject([{ grossCents: 3000, feeCents: 90, netCents: 2910 }]);
  });

  it("records a payment without the app's metadata with purpose type other", async () => {
    api.metadata = null;
    const { body, event } = fixture("payment-updated");
    expect(await send(body)).toBe(200);
    expect(await paymentsOf(event.data.object.payment!.id as string)).toMatchObject([{ payerPersonId: null, purposeType: "other", purposeId: null }]);
  });

  it("records a payment that isn't completed, and an event type it doesn't use, as ignored", async () => {
    const pending = fixture("payment-updated", (e) => {
      e.data.object.payment!.status = "APPROVED";
    });
    expect(await send(pending.body)).toBe(200);
    expect(await paymentsOf(pending.event.data.object.payment!.id as string)).toEqual([]);
    expect(await eventOf(pending.event.event_id)).toMatchObject([{ outcome: "ignored" }]);
    const other = fixture("payment-updated", (e) => Object.assign(e, { type: "dispute.created" }));
    expect(await send(other.body)).toBe(200);
    expect(await eventOf(other.event.event_id)).toMatchObject([{ outcome: "ignored" }]);
    expect(seen).toEqual([]);
  });

  it("ignores a payment that isn't completed even when it lacks the fields a completed one has", async () => {
    const failed = fixture("payment-updated", (e) => {
      e.data.object.payment = { id: "SAMPLEfailed", status: "FAILED" };
    });
    expect(await send(failed.body)).toBe(200);
    expect(await eventOf(failed.event.event_id)).toMatchObject([{ outcome: "ignored" }]);
  });

  it("answers 400 to a completed payment in a currency without cents, and records nothing", async () => {
    const yen = fixture("payment-updated", (e) => {
      const p = e.data.object.payment!;
      p.total_money = { amount: 3000, currency: "JPY" };
      p.processing_fee = [{ amount_money: { amount: 117, currency: "JPY" } }];
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await send(yen.body)).toBe(400);
    warn.mockRestore();
    expect(await paymentsOf(yen.event.data.object.payment!.id as string)).toEqual([]);
    expect(await eventOf(yen.event.event_id)).toEqual([]);
  });
});

describe("Square refunds", () => {
  it("records a completed refund against its payment with the fee Square gave back", async () => {
    const paymentId = await paid();
    const { body, event } = fixture("refund-updated", (e) => {
      e.data.object.refund!.payment_id = paymentId;
    });
    expect(await send(body)).toBe(200);
    const [stored] = await paymentsOf(paymentId);
    const refunds = await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, stored!.id)));
    expect(refunds).toMatchObject([{ providerRefundId: event.data.object.refund!.id, amountCents: 1000, feeReturnedCents: 29, netCents: 971, refundedAt: new Date("2026-12-30T18:00:04Z") }]);
    expect(await send(body)).toBe(200);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, stored!.id)))).toHaveLength(1);
  });

  it("ignores a refund that isn't completed, and answers 409 to one for a payment the club hasn't recorded", async () => {
    const paymentId = await paid();
    const pending = fixture("refund-updated", (e) => Object.assign(e.data.object.refund!, { payment_id: paymentId, status: "PENDING" }));
    expect(await send(pending.body)).toBe(200);
    expect(await eventOf(pending.event.event_id)).toMatchObject([{ outcome: "ignored" }]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await send(fixture("refund-updated").body)).toBe(409);
    warn.mockRestore();
    const failed = fixture("refund-updated", (e) => {
      e.data.object.refund = { id: "SAMPLErefundFailed", status: "FAILED" };
    });
    expect(await send(failed.body)).toBe(200);
    expect(await eventOf(failed.event.event_id)).toMatchObject([{ outcome: "ignored" }]);
  });

  it("dates a refund without updated_at by its created_at, and gives back no fee when Square shows none", async () => {
    const paymentId = await paid();
    const { body, event } = fixture("refund-updated", (e) => {
      const r = e.data.object.refund!;
      r.payment_id = paymentId;
      delete r.updated_at;
      delete r.processing_fee;
    });
    expect(await send(body)).toBe(200);
    const refunds = await inClub((tx) => tx.select().from(refund).where(eq(refund.providerRefundId, event.data.object.refund!.id as string)));
    expect(refunds).toMatchObject([{ amountCents: 1000, feeReturnedCents: 0, refundedAt: new Date("2026-12-30T18:00:00Z") }]);
  });

  it("asks Square for a refund in the payment's currency, with an idempotency key of at most 45 characters", async () => {
    expect(await squareProvider.refund(credentials, { providerPaymentId: "SAMPLEpayment0001", amountCents: 1000, idempotencyKey: "SAMPLE-key-1" })).toEqual({ providerRefundId: "SAMPLErefundNew" });
    expect(seen.map((call) => `${call.method} ${call.path}`)).toEqual(["GET /v2/payments/SAMPLEpayment0001", "POST /v2/refunds"]);
    expect(JSON.parse(seen[1]!.body)).toEqual({ idempotency_key: "SAMPLE-key-1", payment_id: "SAMPLEpayment0001", amount_money: { amount: 1000, currency: "USD" } });
    const long = "SAMPLE-".repeat(10);
    await squareProvider.refund(credentials, { providerPaymentId: "SAMPLEpayment0001", amountCents: 1000, idempotencyKey: long });
    await squareProvider.refund(credentials, { providerPaymentId: "SAMPLEpayment0001", amountCents: 1000, idempotencyKey: long });
    const [first, second] = [JSON.parse(seen[3]!.body).idempotency_key as string, JSON.parse(seen[5]!.body).idempotency_key as string];
    expect(first.length).toBeLessThanOrEqual(45);
    expect(first).toBe(second);
  });
});

describe("Square payouts", () => {
  it("records a paid payout once with its amount, currency and arrival date", async () => {
    const { body, event } = fixture("payout-paid");
    const id = event.data.object.payout!.id as string;
    expect(await send(body)).toBe(200);
    expect(await send(body)).toBe(200);
    expect(await inClub((tx) => tx.select().from(payout).where(eq(payout.providerPayoutId, id)))).toMatchObject([
      { provider: "square", amountCents: 2883, currency: "USD", arrivedAt: new Date("2027-01-02T00:00:00Z") },
    ]);
  });
});
