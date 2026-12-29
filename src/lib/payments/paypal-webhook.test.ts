import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { club, payment, paymentEvent, person, refund, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handleWebhook, providers } from ".";
import { paypalProvider, setPayPalBaseUrlForTests } from "./paypal.ts";

// Sample data only. PayPal is a local HTTP server standing in for api-m.paypal.com: no live call.
// Webhook bodies are the fixtures in fixtures/paypal; the stand-in's verification answers SUCCESS
// unless a test says otherwise.
const clubId = randomUUID();
const payer = randomUUID();
const credentials = { clientId: "SAMPLE-client-id-0002", clientSecret: "SAMPLE-client-secret-0002", webhookId: "1SAMPLE0WEBHOOK0ID", environment: "sandbox" };
const keyDir = mkdtempSync(join(tmpdir(), "myarc-paypal-"));
const options = { clubId: async () => clubId, providers, allow: () => true };

type Seen = { method: string; path: string; headers: IncomingMessage["headers"]; body: string };
let seen: Seen[] = [];
// What the stand-in answers: the verification result, the capture call's status, and the capture it returns.
const defaults = { verification: "SUCCESS", captureStatus: 201, fetched: null as Record<string, unknown> | null };
const api = { ...defaults };
let server: Server;

function answer(method: string, path: string, body: string): { status: number; body: unknown } {
  if (method === "POST" && path === "/v1/oauth2/token") return { status: 200, body: { access_token: "A21SAMPLE-token", token_type: "Bearer", expires_in: 32400 } };
  if (method === "POST" && path === "/v1/notifications/verify-webhook-signature") return { status: 200, body: { verification_status: api.verification } };
  if (method === "POST" && /^\/v2\/checkout\/orders\/[^/]+\/capture$/.test(path)) {
    return api.captureStatus === 201 ? { status: 201, body: { id: path.split("/")[4], status: "COMPLETED" } } : { status: api.captureStatus, body: { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] } };
  }
  const capture = /^\/v2\/payments\/captures\/([^/]+)$/.exec(path);
  if (method === "GET" && capture) return { status: 200, body: api.fetched ?? { id: capture[1], status: "COMPLETED", amount: { currency_code: "USD", value: "30.00" } } };
  if (method === "POST" && /^\/v2\/payments\/captures\/[^/]+\/refund$/.test(path)) {
    return { status: 201, body: { id: "SAMPLE1REFUNDNEW", status: "COMPLETED", amount: (JSON.parse(body) as { amount: unknown }).amount } };
  }
  return { status: 404, body: { name: "RESOURCE_NOT_FOUND" } };
}

type Fixture = { id: string; event_type: string; resource: Record<string, unknown> & { id: string; status: string; links?: { rel: string; href: string }[] } };
let run = 0;
/** A fixture with this test's own IDs, as the raw body PayPal would send. */
function fixture(name: string, edit: (event: Fixture) => void = () => {}): { body: string; event: Fixture } {
  const tag = `${randomUUID().slice(0, 8).toUpperCase()}${++run}`;
  const text = readFileSync(join(import.meta.dirname, "fixtures/paypal", `${name}.json`), "utf8").replaceAll("SAMPLE", `SAMPLE${tag}`).replace("PAYER", payer);
  const event = JSON.parse(text) as Fixture;
  edit(event);
  return { body: JSON.stringify(event), event };
}

const headers = {
  "paypal-transmission-id": "SAMPLE-transmission",
  "paypal-transmission-time": "2026-12-29T18:00:00Z",
  "paypal-transmission-sig": "SAMPLEsignature==",
  "paypal-cert-url": "https://api.sandbox.paypal.com/v1/notifications/certs/CERT-SAMPLE",
  "paypal-auth-algo": "SHA256withRSA",
  "content-type": "application/json",
};
const send = async (body: string) => (await handleWebhook(new Request("http://localhost/api/payments/paypal/webhook", { method: "POST", body, headers }), "paypal", options)).status;
const inClub = <T>(fn: Parameters<typeof withClub<T>>[1]) => withClub(clubId, fn);
const paymentsOf = (id: string) => inClub((tx) => tx.select().from(payment).where(eq(payment.providerPaymentId, id)));
const eventsOf = (id: string) => inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, id)));
const calls = () => seen.filter((call) => call.path !== "/v1/oauth2/token" && call.path !== "/v1/notifications/verify-webhook-signature").map((call) => `${call.method} ${call.path}`);

/** Records a completed capture and returns its ID. */
async function paid(): Promise<string> {
  const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED");
  expect(await send(body)).toBe(200);
  return event.resource.id;
}
const refundFor = (captureId: string, edit: (event: Fixture) => void = () => {}) =>
  fixture("PAYMENT.CAPTURE.REFUNDED", (event) => {
    event.resource.links = [{ rel: "up", href: `https://api-m.sandbox.paypal.com/v2/payments/captures/${captureId}` }];
    edit(event);
  });

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString()));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://paypal.local").pathname;
      seen.push({ method: request.method ?? "", path, headers: request.headers, body: data });
      const result = answer(request.method ?? "", path, data);
      response.writeHead(result.status, { "content-type": "application/json" });
      response.end(JSON.stringify(result.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setPayPalBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await inClub((tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
  await inClub((tx) => tx.insert(person).values({ id: payer, clubId, name: "N0CALL Sample", email: "n0call@example.org" }));
  await setSetting(clubId, "payments.credentials", { paypal: credentials });
});

beforeEach(() => {
  seen = [];
  Object.assign(api, defaults);
});

afterAll(async () => {
  setPayPalBaseUrlForTests(undefined);
  await new Promise((done) => server.close(done));
  await inClub((tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("PayPal webhooks", () => {
  it("is registered as paypal", () => {
    expect(providers.paypal).toBe(paypalProvider);
  });

  it("captures an approved order once per order, and records the event as ignored", async () => {
    const { body, event } = fixture("CHECKOUT.ORDER.APPROVED");
    expect(await send(body)).toBe(200);
    const capture = seen.find((call) => call.path.endsWith("/capture"))!;
    expect(capture.path).toBe(`/v2/checkout/orders/${event.resource.id}/capture`);
    expect(capture.headers["paypal-request-id"]).toBe(`capture-${event.resource.id}`);
    expect(capture.headers.authorization).toBe("Bearer A21SAMPLE-token");
    expect(await eventsOf(event.id)).toMatchObject([{ eventType: "CHECKOUT.ORDER.APPROVED", outcome: "ignored" }]);
    // A replay asks PayPal again with the same request ID, so PayPal captures once, and records nothing new.
    seen = [];
    expect(await send(body)).toBe(200);
    expect(seen.find((call) => call.path.endsWith("/capture"))?.headers["paypal-request-id"]).toBe(`capture-${event.resource.id}`);
    expect(await eventsOf(event.id)).toHaveLength(1);
  });

  it("takes an order PayPal says is already captured as done", async () => {
    api.captureStatus = 422;
    const { body, event } = fixture("CHECKOUT.ORDER.APPROVED");
    expect(await send(body)).toBe(200);
    expect(calls()).toEqual([`POST /v2/checkout/orders/${event.resource.id}/capture`]);
    expect(await eventsOf(event.id)).toMatchObject([{ outcome: "ignored" }]);
  });

  it("fails an approval it couldn't capture for another reason, so PayPal sends it again", async () => {
    api.captureStatus = 500;
    const { body, event } = fixture("CHECKOUT.ORDER.APPROVED");
    expect(await send(body)).toBe(400);
    expect(await eventsOf(event.id)).toHaveLength(0);
  });

  it("records a completed capture once, with PayPal's fee, the payer and the purpose", async () => {
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED");
    expect(await send(body)).toBe(200);
    expect(calls()).toEqual([]);
    expect(await send(body)).toBe(200);
    expect(await paymentsOf(event.resource.id)).toMatchObject([
      { provider: "paypal", grossCents: 3000, feeCents: 154, netCents: 2846, currency: "USD", payerPersonId: payer, purposeType: "application", purposeId: "8f7c1e2a-0000-4000-8000-000000000001", paidAt: new Date("2026-12-29T18:00:00Z") },
    ]);
    expect(await eventsOf(event.id)).toMatchObject([{ eventType: "PAYMENT.CAPTURE.COMPLETED", outcome: "recorded" }]);
  });

  it("refuses a webhook PayPal doesn't verify, and records nothing", async () => {
    api.verification = "FAILURE";
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED");
    expect(await send(body)).toBe(400);
    expect(await paymentsOf(event.resource.id)).toHaveLength(0);
    expect(calls()).toEqual([]);
  });

  it("fetches a capture that came without its fee, and fails it while PayPal has none", async () => {
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => delete e.resource.seller_receivable_breakdown);
    const id = event.resource.id;
    api.fetched = { id, status: "COMPLETED", create_time: "2026-12-29T18:00:00Z", custom_id: event.resource.custom_id };
    expect(await send(body)).toBe(400);
    expect(calls()).toEqual([`GET /v2/payments/captures/${id}`]);
    expect(await eventsOf(event.id)).toHaveLength(0);
    api.fetched = { ...api.fetched, seller_receivable_breakdown: { gross_amount: { currency_code: "USD", value: "30.00" }, paypal_fee: { currency_code: "USD", value: "1.20" } } };
    expect(await send(body)).toBe(200);
    expect(await paymentsOf(id)).toMatchObject([{ grossCents: 3000, feeCents: 120, netCents: 2880, payerPersonId: payer }]);
  });

  it("records a capture whose breakdown has no fee with a fee of zero, without asking PayPal", async () => {
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => delete (e.resource.seller_receivable_breakdown as { paypal_fee?: unknown }).paypal_fee);
    expect(await send(body)).toBe(200);
    expect(calls()).toEqual([]);
    expect(await paymentsOf(event.resource.id)).toMatchObject([{ grossCents: 3000, feeCents: 0, netCents: 3000 }]);
  });

  it("refuses a fee in another currency than the payment", async () => {
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => {
      (e.resource.seller_receivable_breakdown as { paypal_fee: unknown }).paypal_fee = { currency_code: "EUR", value: "1.40" };
    });
    expect(await send(body)).toBe(400);
    expect(await paymentsOf(event.resource.id)).toHaveLength(0);
  });

  it("records a capture without the app's custom ID as purpose other", async () => {
    const { body, event } = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => delete e.resource.custom_id);
    expect(await send(body)).toBe(200);
    expect(await paymentsOf(event.resource.id)).toMatchObject([{ payerPersonId: null, purposeType: "other", purposeId: null }]);
  });

  it("ignores a capture that isn't completed and events it doesn't use", async () => {
    const pending = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => (e.resource.status = "PENDING"));
    expect(await send(pending.body)).toBe(200);
    expect(await paymentsOf(pending.event.resource.id)).toHaveLength(0);
    const other = fixture("PAYMENT.CAPTURE.COMPLETED", (e) => (e.event_type = "CUSTOMER.DISPUTE.CREATED"));
    expect(await send(other.body)).toBe(200);
    for (const { event } of [pending, other]) expect(await eventsOf(event.id)).toMatchObject([{ outcome: "ignored" }]);
  });

  it("records a completed refund against its capture, with the fee PayPal gave back, once", async () => {
    const captureId = await paid();
    const { body, event } = refundFor(captureId);
    expect(await send(body)).toBe(200);
    expect(await send(body)).toBe(200);
    const [original] = await paymentsOf(captureId);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, original!.id)))).toMatchObject([
      { providerRefundId: event.resource.id, amountCents: 1000, feeReturnedCents: 39, netCents: 961, refundedAt: new Date("2026-12-30T18:00:00Z") },
    ]);
  });

  it("takes a refund's own amount and no returned fee when it has no breakdown", async () => {
    const captureId = await paid();
    const { body, event } = refundFor(captureId, (e) => {
      delete e.resource.seller_payable_breakdown;
      e.resource.amount = { currency_code: "USD", value: "5.5" };
    });
    expect(await send(body)).toBe(200);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.providerRefundId, event.resource.id)))).toMatchObject([{ amountCents: 550, feeReturnedCents: 0, netCents: 550 }]);
  });

  it("ignores a refund that isn't completed", async () => {
    const captureId = await paid();
    const { body, event } = refundFor(captureId, (e) => (e.resource.status = "PENDING"));
    expect(await send(body)).toBe(200);
    expect(await eventsOf(event.id)).toMatchObject([{ outcome: "ignored" }]);
  });

  it("answers 409 to a refund for a capture the club hasn't recorded", async () => {
    const { body, event } = refundFor("SAMPLEUNKNOWNCAPTURE");
    expect(await send(body)).toBe(409);
    expect(await eventsOf(event.id)).toHaveLength(0);
  });

  it("asks for a refund from the app in the capture's currency with the idempotency key", async () => {
    const captureId = await paid();
    seen = [];
    const key = randomUUID();
    expect(await paypalProvider.refund(credentials, { providerPaymentId: captureId, amountCents: 1000, idempotencyKey: key })).toEqual({ providerRefundId: "SAMPLE1REFUNDNEW" });
    expect(calls()).toEqual([`GET /v2/payments/captures/${captureId}`, `POST /v2/payments/captures/${captureId}/refund`]);
    const call = seen.find((c) => c.path.endsWith("/refund"))!;
    expect(call.headers["paypal-request-id"]).toBe(key);
    expect(JSON.parse(call.body)).toEqual({ amount: { currency_code: "USD", value: "10.00" } });
  });
});
