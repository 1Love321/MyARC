import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, payment, paymentEvent, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { createRateLimiter, handleWebhook, MAX_BODY_BYTES, providers } from ".";
import { readPaymentSettings } from "./settings.ts";
import { SQUARE_SIGNATURE_HEADER, squareProvider, squareSignature } from "./square.ts";
import { signTestWebhook, TEST_SIGNATURE_HEADER, testProvider } from "./test-adapter.ts";

// Sample data only. The club and its payment rows stay after the run: they are append-only.
const clubId = randomUUID();
const secret = "whsec_sample_only";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-payments-"));
const registry = { test: testProvider };
const options = { clubId: async () => clubId, providers: registry, allow: () => true };
const url = "http://localhost/api/payments/test/webhook";

function samplePayment() {
  return {
    kind: "payment",
    eventId: `evt_${randomUUID()}`,
    type: "checkout.completed",
    providerPaymentId: `pay_${randomUUID()}`,
    grossCents: 3000,
    feeCents: 117,
    currency: "USD",
    paidAt: "2026-12-01T15:00:00Z",
    payerPersonId: null,
    purposeType: "dues",
    purposeId: null,
  };
}

function signed(body: string, signature = signTestWebhook(secret, body), headers: Record<string, string> = {}) {
  return new Request(url, { method: "POST", body, headers: { [TEST_SIGNATURE_HEADER]: signature, "content-type": "application/json", ...headers } });
}

const paymentsWith = (id: string) => withClub(clubId, (tx) => tx.select().from(payment).where(eq(payment.providerPaymentId, id)));

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
  await setSetting(clubId, "payments.credentials", { test: { webhookSecret: secret } });
});

afterAll(async () => {
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("the payment webhook", () => {
  it("records a signed payment once, and answers 200 to a replay", async () => {
    const event = samplePayment();
    const body = JSON.stringify(event);
    expect((await handleWebhook(signed(body), "test", options)).status).toBe(200);
    expect((await handleWebhook(signed(body), "test", options)).status).toBe(200);
    expect(await paymentsWith(event.providerPaymentId)).toMatchObject([{ grossCents: 3000, feeCents: 117, netCents: 2883 }]);
    const events = await withClub(clubId, (tx) => tx.select().from(paymentEvent).where(eq(paymentEvent.providerEventId, event.eventId)));
    expect(events).toHaveLength(1);
  });

  it("refuses a wrong or missing signature without reading the event", async () => {
    const parse = vi.spyOn(testProvider, "parseWebhook");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const event = samplePayment();
    const body = JSON.stringify(event);
    expect((await handleWebhook(signed(body, signTestWebhook("not-the-secret", body)), "test", options)).status).toBe(400);
    expect((await handleWebhook(signed(body, ""), "test", options)).status).toBe(400);
    const unsigned = new Request(url, { method: "POST", body, headers: { "content-type": "application/json" } });
    expect((await handleWebhook(unsigned, "test", options)).status).toBe(400);
    expect((await handleWebhook(signed(body + " "), "test", { ...options })).status).toBe(200);
    expect((await handleWebhook(signed(body, signTestWebhook(secret, body + "x")), "test", options)).status).toBe(400);
    expect(parse).toHaveBeenCalledTimes(1);
    // Logs say what happened, never the body or a secret.
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(event.providerPaymentId);
    expect(logged).not.toContain(secret);
    parse.mockRestore();
    warn.mockRestore();
  });

  it("answers 404 to an unknown provider or one the club hasn't set up", async () => {
    const body = JSON.stringify(samplePayment());
    expect((await handleWebhook(signed(body), "nope", options)).status).toBe(404);
    expect((await handleWebhook(signed(body), "constructor", options)).status).toBe(404);
    const other = { ...testProvider, name: "other" };
    expect((await handleWebhook(signed(body), "other", { ...options, providers: { other } })).status).toBe(404);
  });

  it("passes the adapter the webhook address the settings screen shows, built from club.address", async () => {
    const verify = vi.spyOn(testProvider, "verifyWebhook");
    await setSetting(clubId, "club.address", "https://members.example.org");
    try {
      const spoofed = signed(JSON.stringify(samplePayment()), undefined, { host: "attacker.example.net" });
      expect((await handleWebhook(spoofed, "test", options)).status).toBe(200);
      const shown = await withClub(clubId, (tx) => readPaymentSettings(tx, clubId, { providers: registry }));
      expect(verify.mock.calls[0]![3]).toEqual({ webhookUrl: shown.providers[0]!.webhookUrl });
      expect(shown.providers[0]!.webhookUrl).toBe("https://members.example.org/api/payments/test/webhook");
    } finally {
      verify.mockRestore();
      await setSetting(clubId, "club.address", "http://localhost:3000");
    }
  });

  it("answers 400 to a Square webhook signed under another key or for another address", async () => {
    const keys = { accessToken: "EAAAsample-access-token-0000000000000001", locationId: "LSAMPLE0LOCATION", webhookSignatureKey: "SAMPLE-signature-key-0001", environment: "sandbox" };
    await setSetting(clubId, "payments.credentials", { test: { webhookSecret: secret }, square: keys });
    try {
      const body = JSON.stringify({ event_id: `SAMPLE-${randomUUID()}`, type: "payment.updated" });
      const square = (signature: string) => new Request("http://localhost/api/payments/square/webhook", { method: "POST", body, headers: { [SQUARE_SIGNATURE_HEADER]: signature } });
      const squareOptions = { ...options, providers: { square: squareProvider } };
      const route = "http://localhost:3000/api/payments/square/webhook";
      expect((await handleWebhook(square(squareSignature("SAMPLE-other-key-000001", route, body)), "square", squareOptions)).status).toBe(400);
      expect((await handleWebhook(square(squareSignature(keys.webhookSignatureKey, "https://attacker.example.net/api/payments/square/webhook", body)), "square", squareOptions)).status).toBe(400);
      const verify = vi.spyOn(squareProvider, "verifyWebhook");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      // Signed for the club's address it passes the check; reading the event is Part 2 of #133.
      await handleWebhook(square(squareSignature(keys.webhookSignatureKey, route, body)), "square", squareOptions);
      expect(await verify.mock.results[0]!.value).toBe(true);
      verify.mockRestore();
      warn.mockRestore();
    } finally {
      await setSetting(clubId, "payments.credentials", { test: { webhookSecret: secret } });
    }
  });

  it("answers 413 to a body over the limit", async () => {
    const big = "x".repeat(MAX_BODY_BYTES + 1);
    expect((await handleWebhook(signed(big), "test", options)).status).toBe(413);
    const streamed = new Request(url, { method: "POST", body: new Blob([big]).stream(), duplex: "half" } as RequestInit);
    expect((await handleWebhook(streamed, "test", options)).status).toBe(413);
    // A declared length over the limit is refused before the body is read.
    const declared = signed("{}", undefined, { "content-length": String(MAX_BODY_BYTES + 1) });
    expect((await handleWebhook(declared, "test", options)).status).toBe(413);
    expect(declared.bodyUsed).toBe(false);
  });

  it("answers 429 past 60 requests a minute from one client address", async () => {
    let now = 0;
    const allow = createRateLimiter(undefined, () => now);
    const from = (address: string) => signed(JSON.stringify(samplePayment()), "", { "x-forwarded-for": address });
    const statuses = [];
    for (let i = 0; i < 61; i++) statuses.push((await handleWebhook(from("192.0.2.1"), "test", { ...options, allow })).status);
    expect(statuses.slice(0, 60).every((s) => s === 400)).toBe(true);
    expect(statuses[60]).toBe(429);
    expect((await handleWebhook(from("192.0.2.2"), "test", { ...options, allow })).status).toBe(400);
    now = 60_000;
    expect((await handleWebhook(from("192.0.2.1"), "test", { ...options, allow })).status).toBe(400);
  });

  it("answers 400 to a verified body that isn't a valid event, and 404 to an empty credential set", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await handleWebhook(signed(JSON.stringify({ ...samplePayment(), grossCents: 10.5 })), "test", options)).status).toBe(400);
    expect((await handleWebhook(signed("not json"), "test", options)).status).toBe(400);
    const other = { ...testProvider, name: "other" };
    await setSetting(clubId, "payments.credentials", { test: { webhookSecret: secret }, other: {} });
    expect((await handleWebhook(signed("{}"), "other", { ...options, providers: { other } })).status).toBe(404);
    await setSetting(clubId, "payments.credentials", { test: { webhookSecret: secret } });
    warn.mockRestore();
  });

  it("answers 500 with only the error name logged when the check itself fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwing = { ...testProvider, verifyWebhook: () => Promise.reject(new Error(`leaked ${secret}`)) };
    expect((await handleWebhook(signed("{}"), "test", { ...options, providers: { test: throwing } })).status).toBe(500);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
    warn.mockRestore();
  });

  it("does no database work for a request the rate limit refuses", async () => {
    const lookup = vi.fn(async () => clubId);
    expect((await handleWebhook(signed("{}"), "test", { ...options, clubId: lookup, allow: () => false })).status).toBe(429);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("refuses new addresses once the limiter is full, until old windows expire", () => {
    let now = 0;
    const allow = createRateLimiter({ requests: 60, windowMs: 60_000 }, () => now, 2);
    expect([allow("a"), allow("b"), allow("c"), allow("a")]).toEqual([true, true, false, true]);
    now = 60_000;
    expect(allow("c")).toBe(true);
  });

  it("answers 409 to a refund of a payment not recorded yet, so the processor retries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refund = { kind: "refund", eventId: `evt_${randomUUID()}`, type: "refund.completed", providerPaymentId: `pay_${randomUUID()}`, providerRefundId: "re_1", amountCents: 100, feeReturnedCents: 0, refundedAt: "2026-12-02T00:00:00Z" };
    expect((await handleWebhook(signed(JSON.stringify(refund)), "test", options)).status).toBe(409);
    warn.mockRestore();
  });

  it("stores credentials only encrypted", async () => {
    const [row] = await withClub(clubId, (tx) => tx.select().from(setting).where(eq(setting.key, "payments.credentials")));
    expect(row?.isSecret).toBe(true);
    expect(JSON.stringify(row?.value)).not.toContain(secret);
  });

  it("registers the Stripe, PayPal and Square adapters under their own names", () => {
    expect(Object.keys(providers)).toEqual(["stripe", "paypal", "square"]);
    for (const [name, provider] of Object.entries(providers)) expect(provider.name).toBe(name);
  });
});

describe("the test adapter", () => {
  it("covers checkout and refund", async () => {
    const checkout = await testProvider.createCheckout({}, { amountCents: 3000, currency: "USD", description: "2027 dues", payerPersonId: null, purposeType: "dues", purposeId: null, successUrl: "https://club.example.org/ok", cancelUrl: "https://club.example.org/cancel" });
    expect(checkout.url).toMatch(/^https:\/\/checkout\.example\.org\//);
    expect((await testProvider.refund({}, { providerPaymentId: "pay_1", amountCents: 100, idempotencyKey: "k1" })).providerRefundId).toMatch(/^re_/);
  });
});
