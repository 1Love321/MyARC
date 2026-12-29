import { randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { club, payment, paymentEvent, payout, person, refund, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handleWebhook, providers } from ".";
import { setStripeEndpointForTests, STRIPE_SIGNATURE_HEADER, stripeProvider } from "./stripe.ts";

// Sample data only. Stripe is a local HTTP server standing in for api.stripe.com: no live call.
// Webhook bodies are the fixtures in fixtures/stripe, signed with the stripe package's own helper.
const clubId = randomUUID();
const payer = randomUUID();
const webhookSecret = "whsec_sample_only";
const credentials = { secretKey: "sk_test_sample_only", webhookSecret };
const keyDir = mkdtempSync(join(tmpdir(), "myarc-stripe-"));
const options = { clubId: async () => clubId, providers, allow: () => true };

type Seen = { method: string; path: string; headers: IncomingMessage["headers"]; body: URLSearchParams };
let seen: Seen[] = [];
// What the stand-in's balance transactions hold (null: none yet). A refund's takes money out.
const defaults = { paymentFee: 117 as number | null, currency: "usd", refundAmount: 1000, refundFee: 0 as number | null };
const api = { ...defaults };
let server: Server;

function answer(path: string, method: string, body: URLSearchParams): unknown {
  if (method === "POST" && path === "/v1/checkout/sessions") return { id: "cs_test_new", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_test_new" };
  if (method === "POST" && path === "/v1/refunds") return { id: "re_new", object: "refund", payment_intent: body.get("payment_intent"), amount: Number(body.get("amount")) };
  const intent = path.match(/^\/v1\/payment_intents\/([^/]+)$/);
  if (intent) {
    const balance = api.paymentFee === null ? null : { id: "txn_pay", object: "balance_transaction", amount: 3000, fee: api.paymentFee, currency: api.currency, created: 1796137150 };
    return { id: intent[1], object: "payment_intent", latest_charge: { id: "ch_SAMPLE", object: "charge", balance_transaction: balance } };
  }
  const re = path.match(/^\/v1\/refunds\/([^/]+)$/);
  if (re) {
    const balance = api.refundFee === null ? null : { id: "txn_re", object: "balance_transaction", amount: -api.refundAmount, fee: api.refundFee, currency: api.currency, created: 1796223550 };
    return { id: re[1], object: "refund", balance_transaction: balance };
  }
  return null;
}

type Fixture = { id: string; type: string; data: { object: { id: string; payment_intent: string; metadata: Record<string, string>; [key: string]: unknown } } };
let run = 0;
/** A fixture with this test's own IDs, as the raw body Stripe would send. */
function fixture(name: string, edit: (event: Fixture) => void = () => {}): { body: string; event: Fixture } {
  const tag = `${randomUUID().slice(0, 8)}${++run}`;
  const text = readFileSync(join(import.meta.dirname, "fixtures/stripe", `${name}.json`), "utf8").replaceAll("SAMPLE", `SAMPLE${tag}`).replace("PAYER", payer);
  const event = JSON.parse(text) as Fixture;
  edit(event);
  return { body: JSON.stringify(event), event };
}

function signed(body: string, { secret = webhookSecret, timestamp }: { secret?: string; timestamp?: number } = {}): Request {
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret, ...(timestamp === undefined ? {} : { timestamp }) });
  return new Request("http://localhost/api/payments/stripe/webhook", { method: "POST", body, headers: { [STRIPE_SIGNATURE_HEADER]: signature, "content-type": "application/json" } });
}

const send = async (request: Request) => (await handleWebhook(request, "stripe", options)).status;
const inClub = <T>(fn: Parameters<typeof withClub<T>>[1]) => withClub(clubId, fn);
const paymentsOf = (id: string) => inClub((tx) => tx.select().from(payment).where(eq(payment.providerPaymentId, id)));

async function paid(): Promise<string> {
  const { body, event } = fixture("checkout.session.completed");
  expect(await send(signed(body))).toBe(200);
  return event.data.object.payment_intent;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString()));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://stripe.local");
      const body = new URLSearchParams(data);
      seen.push({ method: request.method ?? "", path: url.pathname, headers: request.headers, body });
      const result = answer(url.pathname, request.method ?? "", body);
      response.writeHead(result ? 200 : 404, { "content-type": "application/json" });
      response.end(JSON.stringify(result ?? { error: { type: "invalid_request_error", message: "No such object" } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setStripeEndpointForTests({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, protocol: "http" });
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await inClub((tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
  await inClub((tx) => tx.insert(person).values({ id: payer, clubId, name: "N0CALL Sample", email: "n0call@example.org" }));
  await setSetting(clubId, "payments.credentials", { stripe: credentials });
});

beforeEach(() => {
  seen = [];
  Object.assign(api, defaults);
});

afterAll(async () => {
  setStripeEndpointForTests(undefined);
  await new Promise((done) => server.close(done));
  await inClub((tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("Stripe Checkout", () => {
  it("creates a Checkout session for an application with the amount, the purpose and the return addresses", async () => {
    const result = await stripeProvider.createCheckout(credentials, {
      amountCents: 3000, currency: "USD", description: "Membership application", payerPersonId: payer,
      purposeType: "application", purposeId: "app-1", successUrl: "https://club.example.org/paid", cancelUrl: "https://club.example.org/apply",
    });
    expect(result).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_new", providerCheckoutId: "cs_test_new" });
    const [call] = seen;
    expect(call?.headers.authorization).toBe(`Bearer ${credentials.secretKey}`);
    expect(Object.fromEntries(call!.body)).toMatchObject({
      mode: "payment", "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd", "line_items[0][price_data][unit_amount]": "3000",
      "line_items[0][price_data][product_data][name]": "Membership application", success_url: "https://club.example.org/paid", cancel_url: "https://club.example.org/apply",
      "metadata[purposeType]": "application", "metadata[purposeId]": "app-1", "metadata[payerPersonId]": payer, "payment_intent_data[metadata][purposeType]": "application",
    });
  });

  it("creates one for a renewal with no payer and no purpose ID", async () => {
    await stripeProvider.createCheckout(credentials, { amountCents: 2500, currency: "USD", description: "2027 renewal", payerPersonId: null, purposeType: "renewal", purposeId: null, successUrl: "https://club.example.org/a", cancelUrl: "https://club.example.org/b" });
    expect(Object.fromEntries(seen[0]!.body)).toMatchObject({ "line_items[0][price_data][unit_amount]": "2500", "metadata[purposeType]": "renewal", "metadata[purposeId]": "", "metadata[payerPersonId]": "" });
  });

  it("refuses to start without a secret key", async () => {
    await expect(stripeProvider.createCheckout({ webhookSecret }, { amountCents: 1, currency: "USD", description: "Renewal", payerPersonId: null, purposeType: "renewal", purposeId: null, successUrl: "https://club.example.org/a", cancelUrl: "https://club.example.org/b" })).rejects.toThrow("secret key");
    expect(seen).toHaveLength(0);
  });
});

describe("Stripe webhooks", () => {
  it("records a completed Checkout payment once, with Stripe's fee from the balance transaction", async () => {
    const { body, event } = fixture("checkout.session.completed");
    const intent = event.data.object.payment_intent;
    expect(await send(signed(body))).toBe(200);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual([`GET /v1/payment_intents/${intent}`]);
    expect(await send(signed(body))).toBe(200);
    expect(await paymentsOf(intent)).toMatchObject([{ provider: "stripe", grossCents: 3000, feeCents: 117, netCents: 2883, currency: "USD", payerPersonId: payer, purposeType: "application", purposeId: event.data.object.metadata.purposeId, paidAt: new Date(1796137150_000) }]);
    expect(await inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.id)))).toMatchObject([{ eventType: "checkout.session.completed", outcome: "recorded" }]);
  });

  it("refuses a wrong secret, a stale timestamp or no signature, and asks Stripe nothing", async () => {
    const { body, event } = fixture("checkout.session.completed");
    expect(await send(signed(body, { secret: "whsec_not_the_one" }))).toBe(400);
    expect(await send(signed(body, { timestamp: Math.floor(Date.now() / 1000) - 600 }))).toBe(400);
    expect(await send(new Request("http://localhost/api/payments/stripe/webhook", { method: "POST", body }))).toBe(400);
    const otherSignature = signed(body.replace("3000", "3")).headers.get(STRIPE_SIGNATURE_HEADER)!;
    expect(await send(new Request("http://localhost/api/payments/stripe/webhook", { method: "POST", body, headers: { [STRIPE_SIGNATURE_HEADER]: otherSignature } }))).toBe(400);
    expect(seen).toHaveLength(0);
    expect(await paymentsOf(event.data.object.payment_intent)).toHaveLength(0);
  });

  it("fails a payment whose fee isn't known yet, so Stripe sends it again", async () => {
    api.paymentFee = null;
    const { body, event } = fixture("checkout.session.completed");
    expect(await send(signed(body))).toBe(400);
    expect(await paymentsOf(event.data.object.payment_intent)).toHaveLength(0);
    expect(await inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.id)))).toHaveLength(0);
    api.paymentFee = 117;
    expect(await send(signed(body))).toBe(200);
    expect(await paymentsOf(event.data.object.payment_intent)).toHaveLength(1);
  });

  it("ignores an unpaid Checkout session and events it doesn't use", async () => {
    const unpaid = fixture("checkout.session.completed", (e) => (e.data.object.payment_status = "unpaid"));
    expect(await send(signed(unpaid.body))).toBe(200);
    expect(await paymentsOf(unpaid.event.data.object.payment_intent)).toHaveLength(0);
    const subscription = fixture("checkout.session.completed", (e) => (e.data.object.mode = "subscription"));
    expect(await send(signed(subscription.body))).toBe(200);
    for (const { event } of [unpaid, subscription]) {
      expect(await inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.id)))).toMatchObject([{ outcome: "ignored" }]);
    }
    const other = fixture("payout.paid", (e) => (e.type = "customer.updated"));
    expect(await send(signed(other.body))).toBe(200);
    expect(await inClub((tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, other.event.id)))).toMatchObject([{ outcome: "ignored" }]);
  });

  it("records a refund made in Stripe against the original payment, with the fee Stripe gave back", async () => {
    const intent = await paid();
    api.refundFee = -39;
    const { body } = fixture("refund.created", (e) => (e.data.object.payment_intent = intent));
    expect(await send(signed(body))).toBe(200);
    const [original] = await paymentsOf(intent);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, original!.id)))).toMatchObject([{ amountCents: 1000, feeReturnedCents: 39, netCents: 961, refundedAt: new Date(1796223550_000) }]);
  });

  it("records a refund only once it succeeded, and once only", async () => {
    const intent = await paid();
    const pending = fixture("refund.created", (e) => Object.assign(e.data.object, { payment_intent: intent, status: "pending" }));
    expect(await send(signed(pending.body))).toBe(200);
    const [original] = await paymentsOf(intent);
    const refunds = () => inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, original!.id)));
    expect(await refunds()).toHaveLength(0);
    const done = fixture("refund.created", (e) => Object.assign(e, { type: "refund.updated" }) && Object.assign(e.data.object, { id: pending.event.data.object.id, payment_intent: intent }));
    expect(await send(signed(done.body))).toBe(200);
    const again = fixture("refund.created", (e) => Object.assign(e.data.object, { id: pending.event.data.object.id, payment_intent: intent }));
    expect(await send(signed(again.body))).toBe(200);
    expect(await refunds()).toMatchObject([{ amountCents: 1000, feeReturnedCents: 0, netCents: 1000 }]);
  });

  it("asks for a refund from the app with the idempotency key, then records it from its webhook", async () => {
    const intent = await paid();
    expect(await stripeProvider.refund(credentials, { providerPaymentId: intent, amountCents: 1500, idempotencyKey: "refund-key-1" })).toEqual({ providerRefundId: "re_new" });
    const call = seen.find((s) => s.method === "POST" && s.path === "/v1/refunds");
    expect(call?.headers["idempotency-key"]).toBe("refund-key-1");
    expect(Object.fromEntries(call!.body)).toEqual({ payment_intent: intent, amount: "1500" });
    api.refundAmount = 1500;
    const { body } = fixture("refund.created", (e) => Object.assign(e.data.object, { id: "re_new", payment_intent: intent, amount: 1500 }));
    expect(await send(signed(body))).toBe(200);
    const [original] = await paymentsOf(intent);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, original!.id)))).toMatchObject([{ providerRefundId: "re_new", amountCents: 1500 }]);
  });

  it("answers 409 to a refund that arrives before its payment", async () => {
    const { body } = fixture("refund.created");
    expect(await send(signed(body))).toBe(409);
  });

  it("records a delayed payment that succeeded, in the currency it settled in", async () => {
    api.currency = "cad";
    const { body, event } = fixture("checkout.session.completed", (e) => (e.type = "checkout.session.async_payment_succeeded"));
    expect(await send(signed(body))).toBe(200);
    expect(await paymentsOf(event.data.object.payment_intent)).toMatchObject([{ grossCents: 3000, feeCents: 117, currency: "CAD" }]);
  });

  it("fails a refund whose balance transaction isn't there yet, and records nothing", async () => {
    const intent = await paid();
    api.refundFee = null;
    const { body } = fixture("refund.created", (e) => (e.data.object.payment_intent = intent));
    expect(await send(signed(body))).toBe(400);
    const [original] = await paymentsOf(intent);
    expect(await inClub((tx) => tx.select().from(refund).where(eq(refund.paymentId, original!.id)))).toHaveLength(0);
  });

  it("takes nothing until both keys are saved", async () => {
    const { body } = fixture("payout.paid");
    try {
      await setSetting(clubId, "payments.credentials", { stripe: { webhookSecret } });
      expect(await send(signed(body))).toBe(400);
      await setSetting(clubId, "payments.credentials", { stripe: { secretKey: credentials.secretKey } });
      expect(await send(signed(body))).toBe(400);
    } finally {
      await setSetting(clubId, "payments.credentials", { stripe: credentials });
    }
    expect(seen).toHaveLength(0);
  });

  it("records a payout once with its amount and arrival date", async () => {
    const { body, event } = fixture("payout.paid");
    expect(await send(signed(body))).toBe(200);
    expect(await send(signed(body))).toBe(200);
    expect(await inClub((tx) => tx.select().from(payout).where(eq(payout.providerPayoutId, event.data.object.id)))).toMatchObject([{ provider: "stripe", amountCents: 2883, currency: "USD", arrivedAt: new Date(1796256000_000) }]);
  });
});
