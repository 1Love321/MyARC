import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PAYPAL_HEADERS, paypalBaseUrl, paypalProvider, setPayPalBaseUrlForTests } from "./paypal.ts";

// Sample data only. PayPal is a local HTTP server standing in for api-m.paypal.com: no live call.
const credentials = { clientId: "SAMPLE-client-id-0001", clientSecret: "SAMPLE-client-secret-0001", webhookId: "1SAMPLE0WEBHOOK0ID", environment: "sandbox" };
const payer = randomUUID();

type Seen = { method: string; path: string; headers: IncomingMessage["headers"]; body: string };
let seen: Seen[] = [];
// How the stand-in answers: the status for the token request and the verification result.
const defaults = { tokenStatus: 200, verifyStatus: 200, verification: "SUCCESS", orderStatus: 200 };
const api = { ...defaults };
let server: Server;

function answer(method: string, path: string): { status: number; body: unknown } {
  if (method === "POST" && path === "/v1/oauth2/token") {
    return api.tokenStatus === 200
      ? { status: 200, body: { access_token: "A21SAMPLE-token", token_type: "Bearer", expires_in: 32400 } }
      : { status: api.tokenStatus, body: { error: "invalid_client" } };
  }
  if (method === "POST" && path === "/v2/checkout/orders") {
    if (api.orderStatus !== 200) return { status: api.orderStatus, body: { name: "AUTHENTICATION_FAILURE" } };
    return { status: 200, body: { id: "5O190127TN364715T", status: "PAYER_ACTION_REQUIRED", links: [{ rel: "self", href: "https://api-m.sandbox.paypal.com/v2/checkout/orders/5O190127TN364715T" }, { rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T" }] } };
  }
  if (method === "POST" && path === "/v1/notifications/verify-webhook-signature") {
    return { status: api.verifyStatus, body: api.verifyStatus === 200 ? { verification_status: api.verification } : { name: "INTERNAL_SERVER_ERROR" } };
  }
  return { status: 404, body: { name: "RESOURCE_NOT_FOUND" } };
}

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures/paypal", `${name}.json`), "utf8");
const transmission = {
  "paypal-transmission-id": "SAMPLE-0b1c-11ef-transmission",
  "paypal-transmission-time": "2026-12-29T18:00:00Z",
  "paypal-transmission-sig": "SAMPLEsignatureBase64==",
  "paypal-cert-url": "https://api.sandbox.paypal.com/v1/notifications/certs/CERT-SAMPLE",
  "paypal-auth-algo": "SHA256withRSA",
};
const verify = (body: string, headers: Record<string, string> = transmission, keys: Record<string, string> = credentials) =>
  paypalProvider.verifyWebhook(keys, new TextEncoder().encode(body), new Headers(headers));
const without = (values: Record<string, string>, name: string) => Object.fromEntries(Object.entries(values).filter(([key]) => key !== name));
const tokenCalls = () => seen.filter((call) => call.path === "/v1/oauth2/token").length;

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString()));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://paypal.local").pathname;
      seen.push({ method: request.method ?? "", path, headers: request.headers, body: data });
      const result = answer(request.method ?? "", path);
      response.writeHead(result.status, { "content-type": "application/json" });
      response.end(JSON.stringify(result.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setPayPalBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});

beforeEach(() => {
  seen = [];
  Object.assign(api, defaults);
});

afterAll(async () => {
  setPayPalBaseUrlForTests(undefined);
  await new Promise((done) => server.close(done));
});

describe("PayPal keys", () => {
  const formatOf = (key: string) => paypalProvider.credentialFields.find((field) => field.key === key)!.pattern;

  it("describes the client ID, client secret, webhook ID and environment", () => {
    expect(paypalProvider.name).toBe("paypal");
    expect(paypalProvider.credentialFields.map((field) => field.key)).toEqual(["clientId", "clientSecret", "webhookId", "environment"]);
    expect(formatOf("clientId").test(credentials.clientId)).toBe(true);
    expect(formatOf("clientSecret").test(credentials.clientSecret)).toBe(true);
    expect(formatOf("webhookId").test(credentials.webhookId)).toBe(true);
    expect(formatOf("environment").test("live")).toBe(true);
    expect(formatOf("environment").test("sandbox")).toBe(true);
  });

  it("refuses values in the wrong format", () => {
    expect(formatOf("clientId").test("short")).toBe(false);
    expect(formatOf("clientSecret").test("has spaces in it here")).toBe(false);
    expect(formatOf("webhookId").test("lowercase-id-0001")).toBe(false);
    expect(formatOf("environment").test("production")).toBe(false);
  });
});

describe("PayPal connection test", () => {
  it("accepts keys PayPal gives a token for, asking with the client ID and secret", async () => {
    expect(await paypalProvider.testConnection({ ...credentials, clientId: "SAMPLE-client-id-test-ok" })).toEqual({ ok: true });
    const [call] = seen;
    expect(call?.path).toBe("/v1/oauth2/token");
    expect(call?.headers.authorization).toBe(`Basic ${Buffer.from(`SAMPLE-client-id-test-ok:${credentials.clientSecret}`).toString("base64")}`);
    expect(new URLSearchParams(call?.body).get("grant_type")).toBe("client_credentials");
  });

  it("says rejected, unreachable or failed for a 401, a 5xx and another error", async () => {
    api.tokenStatus = 401;
    expect(await paypalProvider.testConnection({ ...credentials, clientId: "SAMPLE-client-id-test-401" })).toEqual({ ok: false, reason: "rejected" });
    api.tokenStatus = 503;
    expect(await paypalProvider.testConnection({ ...credentials, clientId: "SAMPLE-client-id-test-503" })).toEqual({ ok: false, reason: "unreachable" });
    api.tokenStatus = 400;
    expect(await paypalProvider.testConnection({ ...credentials, clientId: "SAMPLE-client-id-test-400" })).toEqual({ ok: false, reason: "failed" });
  });

  it("uses PayPal's sandbox or live address for the saved environment", () => {
    expect(paypalBaseUrl("sandbox")).toBe("https://api-m.sandbox.paypal.com");
    expect(paypalBaseUrl("live")).toBe("https://api-m.paypal.com");
    expect(paypalBaseUrl("production")).toBeUndefined();
    expect(paypalBaseUrl(undefined)).toBeUndefined();
  });

  it("says unreachable when nothing answers", async () => {
    setPayPalBaseUrlForTests("http://127.0.0.1:1");
    try {
      expect(await paypalProvider.testConnection({ ...credentials, clientId: "SAMPLE-client-id-test-none" })).toEqual({ ok: false, reason: "unreachable" });
    } finally {
      setPayPalBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
  });
});

describe("PayPal checkout", () => {
  const request = {
    amountCents: 3050, currency: "USD", description: "Membership application", payerPersonId: payer,
    purposeType: "application", purposeId: "8f7c1e2a-0000-4000-8000-000000000001",
    successUrl: "https://club.example.org/paid", cancelUrl: "https://club.example.org/apply",
  };

  it("creates a CAPTURE order for an application with the amount, the purpose and the return addresses", async () => {
    const result = await paypalProvider.createCheckout(credentials, request);
    expect(result).toEqual({ url: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T", providerCheckoutId: "5O190127TN364715T" });
    const order = seen.find((call) => call.path === "/v2/checkout/orders")!;
    expect(order.headers.authorization).toBe("Bearer A21SAMPLE-token");
    expect(JSON.parse(order.body)).toEqual({
      intent: "CAPTURE",
      purchase_units: [{ amount: { currency_code: "USD", value: "30.50" }, description: "Membership application", custom_id: `${payer}|application|${request.purposeId}` }],
      payment_source: { paypal: { experience_context: { return_url: request.successUrl, cancel_url: request.cancelUrl, user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING" } } },
    });
  });

  it("creates one for a renewal with no payer and no purpose ID, reusing the access token", async () => {
    const keys = { ...credentials, clientId: "SAMPLE-client-id-renewal" };
    await paypalProvider.createCheckout(keys, request);
    await paypalProvider.createCheckout(keys, { ...request, amountCents: 2500, payerPersonId: null, purposeType: "renewal", purposeId: null });
    const order = seen.filter((call) => call.path === "/v2/checkout/orders").at(-1)!;
    expect(JSON.parse(order.body).purchase_units[0]).toMatchObject({ amount: { value: "25.00" }, custom_id: "|renewal|" });
    expect(tokenCalls()).toBe(1);
  });

  it("asks for a new token after PayPal refuses the kept one", async () => {
    const keys = { ...credentials, clientId: "SAMPLE-client-id-revoked" };
    await paypalProvider.createCheckout(keys, request);
    api.orderStatus = 401;
    await expect(paypalProvider.createCheckout(keys, request)).rejects.toThrow();
    api.orderStatus = 200;
    await paypalProvider.createCheckout(keys, request);
    expect(tokenCalls()).toBe(2);
  });

  it("refuses a currency without cents, an amount that isn't whole cents, a long custom ID or missing keys, and calls nothing", async () => {
    await expect(paypalProvider.createCheckout(credentials, { ...request, currency: "JPY" })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, amountCents: 0 })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, amountCents: 10.5 })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, amountCents: -100 })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, currency: "KWD" })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, currency: "XYZ" })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, purposeType: "renewal|other" })).rejects.toThrow();
    await expect(paypalProvider.createCheckout(credentials, { ...request, purposeId: "x".repeat(100) })).rejects.toThrow();
    for (const key of Object.keys(credentials)) await expect(paypalProvider.createCheckout(without(credentials, key), request)).rejects.toThrow();
    await expect(paypalProvider.createCheckout({ ...credentials, environment: "production" }, request)).rejects.toThrow();
    expect(seen).toEqual([]);
  });
});

describe("PayPal webhook verification", () => {
  it("accepts a webhook PayPal verifies, sending the headers, the webhook ID and the exact body", async () => {
    const body = fixture("PAYMENT.CAPTURE.COMPLETED");
    expect(await verify(body)).toBe(true);
    const call = seen.find((c) => c.path === "/v1/notifications/verify-webhook-signature")!;
    expect(call.headers.authorization).toBe("Bearer A21SAMPLE-token");
    expect(JSON.parse(call.body)).toEqual({
      auth_algo: transmission["paypal-auth-algo"],
      cert_url: transmission["paypal-cert-url"],
      transmission_id: transmission["paypal-transmission-id"],
      transmission_sig: transmission["paypal-transmission-sig"],
      transmission_time: transmission["paypal-transmission-time"],
      webhook_id: credentials.webhookId,
      webhook_event: JSON.parse(body),
    });
    // The event is the bytes PayPal sent, not a re-serialized copy.
    expect(call.body.endsWith(`"webhook_event":${body}}`)).toBe(true);
    expect(PAYPAL_HEADERS).toContain("paypal-transmission-sig");
  });

  it("refuses a webhook PayPal says failed", async () => {
    api.verification = "FAILURE";
    expect(await verify(fixture("PAYMENT.CAPTURE.COMPLETED"))).toBe(false);
  });

  it("refuses a missing header, a missing key or a body that isn't one JSON object, and asks PayPal nothing", async () => {
    const body = fixture("PAYMENT.CAPTURE.COMPLETED");
    for (const header of Object.keys(transmission)) {
      expect(await verify(body, without(transmission, header))).toBe(false);
    }
    for (const key of Object.keys(credentials)) {
      expect(await verify(body, transmission, without(credentials, key))).toBe(false);
    }
    expect(await verify(`${body.trimEnd().slice(0, -1)}, "webhook_id": "OTHER"}, "webhook_id": "OTHER"`)).toBe(false);
    expect(await verify("[1, 2]")).toBe(false);
    expect(await verify("not json")).toBe(false);
    expect(seen).toEqual([]);
  });

  it("fails the check when PayPal answers with an error or not at all, so PayPal sends it again", async () => {
    api.verifyStatus = 500;
    await expect(verify(fixture("PAYMENT.CAPTURE.COMPLETED"))).rejects.toThrow();
    setPayPalBaseUrlForTests("http://127.0.0.1:1");
    try {
      await expect(verify(fixture("PAYMENT.CAPTURE.COMPLETED"), transmission, { ...credentials, clientId: "SAMPLE-client-id-none" })).rejects.toThrow();
    } finally {
      setPayPalBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
  });

  it("refuses a webhook PayPal refuses to check (a 4xx)", async () => {
    api.verifyStatus = 400;
    expect(await verify(fixture("PAYMENT.CAPTURE.COMPLETED"))).toBe(false);
  });

  it("fails the check, so PayPal sends it again, on a 401 or 429 or when PayPal gives no token", async () => {
    for (const status of [401, 429]) {
      api.verifyStatus = status;
      await expect(verify(fixture("PAYMENT.CAPTURE.COMPLETED"))).rejects.toThrow();
    }
    api.verifyStatus = 200;
    api.tokenStatus = 403;
    await expect(verify(fixture("PAYMENT.CAPTURE.COMPLETED"), transmission, { ...credentials, clientId: "SAMPLE-client-id-forbidden" })).rejects.toThrow();
  });
});
