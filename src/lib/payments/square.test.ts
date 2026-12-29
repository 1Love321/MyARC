import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setSquareBaseUrlForTests, SQUARE_SIGNATURE_HEADER, SQUARE_VERSION, squareBaseUrl, squareProvider, squareSignature } from "./square.ts";

// Sample data only. Square is a local HTTP server standing in for connect.squareup.com: no live call.
// Webhook bodies are the fixtures in fixtures/square, signed the way Square signs them.
const credentials = { accessToken: "EAAAsample-access-token-0000000000000001", locationId: "LSAMPLE0LOCATION", webhookSignatureKey: "SAMPLE-signature-key-0001", environment: "sandbox" };
const webhookUrl = "https://members.example.org/api/payments/square/webhook";
const payer = randomUUID();

type Seen = { method: string; path: string; headers: IncomingMessage["headers"]; body: string };
let seen: Seen[] = [];
const defaults = { locationStatus: 200, linkStatus: 200 };
const api = { ...defaults };
let server: Server;

function answer(method: string, path: string): { status: number; body: unknown } {
  if (method === "GET" && path === `/v2/locations/${credentials.locationId}`) {
    return api.locationStatus === 200 ? { status: 200, body: { location: { id: credentials.locationId, status: "ACTIVE" } } } : { status: api.locationStatus, body: { errors: [{ category: "AUTHENTICATION_ERROR" }] } };
  }
  if (method === "POST" && path === "/v2/online-checkout/payment-links") {
    if (api.linkStatus === 201) return { status: 200, body: { payment_link: { id: "SAMPLELINK0002", version: 1 } } };
    if (api.linkStatus !== 200) return { status: api.linkStatus, body: { errors: [{ category: "INVALID_REQUEST_ERROR" }] } };
    return { status: 200, body: { payment_link: { id: "SAMPLELINK0001", version: 1, order_id: "SAMPLEorder0001", url: "https://sandbox.square.link/u/SAMPLE01" } } };
  }
  return { status: 404, body: { errors: [{ category: "INVALID_REQUEST_ERROR", code: "NOT_FOUND" }] } };
}

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures/square", `${name}.json`), "utf8");
// Square's scheme, written out independently of the adapter's helper.
const sign = (body: string, { key = credentials.webhookSignatureKey, url = webhookUrl } = {}) => createHmac("sha256", key).update(url + body).digest("base64");
const verify = (body: string, signature: string | null, { keys = credentials as Record<string, string>, url = webhookUrl as string | null } = {}) =>
  squareProvider.verifyWebhook(keys, new TextEncoder().encode(body), new Headers(signature === null ? {} : { [SQUARE_SIGNATURE_HEADER]: signature }), url === null ? undefined : { webhookUrl: url });
const without = (values: Record<string, string>, name: string) => Object.fromEntries(Object.entries(values).filter(([key]) => key !== name));
const checkout = { amountCents: 3000, currency: "USD", description: "2027 dues", payerPersonId: payer, purposeType: "renewal", purposeId: "SAMPLE-renewal-1", successUrl: "https://members.example.org/pay/done", cancelUrl: "https://members.example.org/pay/cancel" };

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString()));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://square.local").pathname;
      seen.push({ method: request.method ?? "", path, headers: request.headers, body: data });
      const result = answer(request.method ?? "", path);
      response.writeHead(result.status, { "content-type": "application/json" });
      response.end(JSON.stringify(result.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setSquareBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});

beforeEach(() => {
  seen = [];
  Object.assign(api, defaults);
});

afterAll(async () => {
  setSquareBaseUrlForTests(undefined);
  await new Promise((done) => server.close(done));
});

describe("Square keys", () => {
  const formatOf = (key: string) => squareProvider.credentialFields.find((field) => field.key === key)!.pattern;

  it("describes the access token, location ID, signature key and environment", () => {
    expect(squareProvider.name).toBe("square");
    expect(squareProvider.credentialFields.map((field) => field.key)).toEqual(["accessToken", "locationId", "webhookSignatureKey", "environment"]);
    for (const [key, value] of Object.entries(credentials)) expect(formatOf(key).test(value)).toBe(true);
    expect(formatOf("environment").test("production")).toBe(true);
  });

  it("refuses values in the wrong format", () => {
    expect(formatOf("accessToken").test("EAAAshort")).toBe(false);
    expect(formatOf("accessToken").test("EAAA token with spaces in it, far too loose")).toBe(false);
    expect(formatOf("locationId").test("lsample0location")).toBe(false);
    expect(formatOf("webhookSignatureKey").test("short")).toBe(false);
    expect(formatOf("environment").test("live")).toBe(false);
  });

  it("uses Square's sandbox or production address for the saved environment", () => {
    expect(squareBaseUrl("sandbox")).toBe("https://connect.squareupsandbox.com");
    expect(squareBaseUrl("production")).toBe("https://connect.squareup.com");
    expect(squareBaseUrl("live")).toBeUndefined();
    expect(squareBaseUrl(undefined)).toBeUndefined();
  });
});

describe("Square connection test", () => {
  it("accepts keys that can read the saved location, sending the token and API version", async () => {
    expect(await squareProvider.testConnection(credentials)).toEqual({ ok: true });
    const [call] = seen;
    expect(call).toMatchObject({ method: "GET", path: `/v2/locations/${credentials.locationId}` });
    expect(call?.headers.authorization).toBe(`Bearer ${credentials.accessToken}`);
    expect(call?.headers["square-version"]).toBe(SQUARE_VERSION);
  });

  it("says rejected for a 401, 403 or 404, unreachable for a 5xx and failed otherwise", async () => {
    const results = [];
    for (const status of [401, 403, 404, 503, 400]) {
      api.locationStatus = status;
      results.push(await squareProvider.testConnection(credentials));
    }
    expect(results.map((r) => (r.ok ? "ok" : r.reason))).toEqual(["rejected", "rejected", "rejected", "unreachable", "failed"]);
  });

  it("says unreachable when nothing answers", async () => {
    setSquareBaseUrlForTests("http://127.0.0.1:1");
    try {
      expect(await squareProvider.testConnection(credentials)).toEqual({ ok: false, reason: "unreachable" });
    } finally {
      setSquareBaseUrlForTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
  });
});

describe("Square payment links", () => {
  it("sends one line item at the club's location with the payer and purpose as order metadata", async () => {
    expect(await squareProvider.createCheckout(credentials, checkout)).toEqual({ url: "https://sandbox.square.link/u/SAMPLE01", providerCheckoutId: "SAMPLELINK0001" });
    const [call] = seen;
    expect(call).toMatchObject({ method: "POST", path: "/v2/online-checkout/payment-links" });
    expect(call?.headers.authorization).toBe(`Bearer ${credentials.accessToken}`);
    expect(call?.headers["square-version"]).toBe(SQUARE_VERSION);
    const sent = JSON.parse(call!.body);
    expect(sent.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.order).toEqual({
      location_id: credentials.locationId,
      line_items: [{ name: "2027 dues", quantity: "1", base_price_money: { amount: 3000, currency: "USD" } }],
      metadata: { payerPersonId: payer, purposeType: "renewal", purposeId: "SAMPLE-renewal-1" },
    });
    expect(sent.checkout_options).toEqual({ redirect_url: checkout.successUrl, allow_tipping: false });
  });

  it("leaves out a missing payer or purpose and uses a new idempotency key each time", async () => {
    await squareProvider.createCheckout(credentials, { ...checkout, payerPersonId: null, purposeId: null, purposeType: "application", currency: "usd" });
    await squareProvider.createCheckout(credentials, checkout);
    const [first, second] = seen.map((call) => JSON.parse(call.body));
    expect(first.order.metadata).toEqual({ purposeType: "application" });
    expect(first.order.line_items[0].base_price_money.currency).toBe("USD");
    expect(first.idempotency_key).not.toBe(second.idempotency_key);
  });

  it("refuses an amount or currency without cents, or missing keys, and calls nothing", async () => {
    await expect(squareProvider.createCheckout(credentials, { ...checkout, currency: "JPY" })).rejects.toThrow();
    await expect(squareProvider.createCheckout(credentials, { ...checkout, currency: "XYZ" })).rejects.toThrow();
    await expect(squareProvider.createCheckout(credentials, { ...checkout, amountCents: 0 })).rejects.toThrow();
    await expect(squareProvider.createCheckout(credentials, { ...checkout, amountCents: 10.5 })).rejects.toThrow();
    for (const key of Object.keys(credentials)) await expect(squareProvider.createCheckout(without(credentials, key), checkout)).rejects.toThrow();
    await expect(squareProvider.createCheckout({ ...credentials, environment: "live" }, checkout)).rejects.toThrow();
    expect(seen).toEqual([]);
  });

  it("fails when Square refuses the link or sends no address", async () => {
    api.linkStatus = 400;
    await expect(squareProvider.createCheckout(credentials, checkout)).rejects.toThrow("Square answered 400.");
    api.linkStatus = 201;
    await expect(squareProvider.createCheckout(credentials, checkout)).rejects.toThrow("without an address");
  });
});

describe("Square webhook signature", () => {
  const body = fixture("payment-updated");

  it("accepts the HMAC of the club's webhook address and the exact body under the signature key", async () => {
    expect(squareSignature(credentials.webhookSignatureKey, webhookUrl, body)).toBe(sign(body));
    expect(await verify(body, sign(body))).toBe(true);
  });

  it("refuses another key, body or address, and a missing or malformed signature", async () => {
    expect(await verify(body, sign(body, { key: "SAMPLE-other-key-000001" }))).toBe(false);
    expect(await verify(`${body} `, sign(body))).toBe(false);
    expect(await verify(body, sign(body, { url: "https://attacker.example.net/api/payments/square/webhook" }))).toBe(false);
    expect(await verify(body, null)).toBe(false);
    expect(await verify(body, "")).toBe(false);
    expect(await verify(body, `${sign(body)}!`)).toBe(false);
    expect(await verify(body, sign(body).slice(0, -2))).toBe(false);
  });

  it("refuses every webhook while a key or the webhook address is missing, and calls Square for nothing", async () => {
    for (const key of Object.keys(credentials)) expect(await verify(body, sign(body), { keys: without(credentials, key) })).toBe(false);
    expect(await verify(body, sign(body), { keys: { ...credentials, environment: "live" } })).toBe(false);
    expect(await verify(body, sign(body), { url: null })).toBe(false);
    expect(seen).toEqual([]);
  });
});
