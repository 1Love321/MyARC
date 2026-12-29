// The Square adapter (P1-06, P1-07, docs/specs/square-payments.md): Square payment links in the
// club's own Square account, and its webhooks, through Square's REST API with fetch (ADR 0029).
// The payer pays on Square's page, so no card data reaches the app. Server code only; nothing here
// logs a body, a token or a key.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { CredentialField, PaymentProvider, ProviderCredentials } from "./provider.ts";

export const SQUARE_SIGNATURE_HEADER = "x-square-hmacsha256-signature";
/** The API version the app's requests and parsing follow (the one square 47.0.0 sends). */
export const SQUARE_VERSION = "2026-12-16";

const BASE_URLS: Readonly<Record<string, string>> = { sandbox: "https://connect.squareupsandbox.com", production: "https://connect.squareup.com" };
const TIMEOUT_MS = 20_000;

/** For tests: where calls go instead of Square's API. */
let baseUrlOverride: string | undefined;
export function setSquareBaseUrlForTests(value: string | undefined): void {
  baseUrlOverride = value;
}

/** Square answered with a status the caller handles. */
export class SquareError extends Error {
  override name = "SquareError";
  constructor(readonly status: number) {
    super(`Square answered ${status}.`);
  }
}

/** Square's API address for a saved environment, or undefined for any other value. */
export function squareBaseUrl(environment: string | undefined): string | undefined {
  return environment && Object.hasOwn(BASE_URLS, environment) ? BASE_URLS[environment] : undefined;
}

type Keys = { accessToken: string; locationId: string; base: string };

function keysOf(credentials: ProviderCredentials): Keys {
  const { accessToken, locationId, webhookSignatureKey, environment } = credentials;
  const base = squareBaseUrl(environment);
  // Without the signature key no payment could be verified, so nothing starts without it.
  if (!accessToken || !locationId || !webhookSignatureKey || !base) throw new Error("The Square keys are not set.");
  return { accessToken, locationId, base: baseUrlOverride ?? base };
}

/** Calls Square's API; the body is sent as JSON. Throws SquareError for a non-2xx answer. */
async function api(keys: Keys, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${keys.base}${path}`, {
    method,
    headers: { authorization: `Bearer ${keys.accessToken}`, "square-version": SQUARE_VERSION, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new SquareError(response.status);
  return response.json();
}

// True for a known currency with exactly two decimal places.
function hasCents(code: string): boolean {
  try {
    return Intl.supportedValuesOf("currency").includes(code) && new Intl.NumberFormat("en-US", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits === 2;
  } catch {
    return false;
  }
}

/** Cents as Square's money, for a currency with two decimal places. */
export function toSquareMoney(cents: number, currency: string): { amount: number; currency: string } {
  const code = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || !hasCents(code)) throw new Error("Square amounts are taken only in a currency with cents.");
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("The amount must be a positive whole number of cents.");
  return { amount: cents, currency: code };
}

/** Square's signature: base64 HMAC-SHA-256 of the notification address followed by the raw body. */
export function squareSignature(signatureKey: string, notificationUrl: string, rawBody: Uint8Array | string): string {
  return createHmac("sha256", signatureKey).update(notificationUrl).update(rawBody).digest("base64");
}

const credentialFields: readonly CredentialField[] = [
  { key: "accessToken", pattern: /^[A-Za-z0-9_-]{32,256}$/ },
  { key: "locationId", pattern: /^[A-Z0-9]{8,32}$/ },
  { key: "webhookSignatureKey", pattern: /^[A-Za-z0-9_-]{16,128}$/ },
  { key: "environment", pattern: /^(sandbox|production)$/ },
];

export const squareProvider: PaymentProvider = {
  name: "square",
  credentialFields,

  // Reading the location needs a valid token with access to it and moves no money; each webhook checks the signature key.
  async testConnection(credentials) {
    try {
      const keys = keysOf(credentials);
      await api(keys, "GET", `/v2/locations/${encodeURIComponent(keys.locationId)}`);
      return { ok: true };
    } catch (error) {
      if (error instanceof SquareError) return { ok: false, reason: [401, 403, 404].includes(error.status) ? "rejected" : error.status >= 500 ? "unreachable" : "failed" };
      if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")) return { ok: false, reason: "unreachable" };
      return { ok: false, reason: "failed" };
    }
  },

  async createCheckout(credentials, request) {
    const money = toSquareMoney(request.amountCents, request.currency);
    const keys = keysOf(credentials);
    // The order keeps the payer and purpose; a payment names its order, so they come back with it.
    const metadata: Record<string, string> = { purposeType: request.purposeType };
    if (request.payerPersonId) metadata.payerPersonId = request.payerPersonId;
    if (request.purposeId) metadata.purposeId = request.purposeId;
    const answer = (await api(keys, "POST", "/v2/online-checkout/payment-links", {
      idempotency_key: randomUUID(),
      order: { location_id: keys.locationId, line_items: [{ name: request.description, quantity: "1", base_price_money: money }], metadata },
      // Square's payment links have no cancel address; the payer can go back from Square's page.
      checkout_options: { redirect_url: request.successUrl, allow_tipping: false },
    })) as { payment_link?: { id?: unknown; url?: unknown } };
    const link = answer.payment_link;
    if (typeof link?.id !== "string" || typeof link.url !== "string") throw new Error("Square returned a payment link without an address.");
    return { url: link.url, providerCheckoutId: link.id };
  },

  async verifyWebhook(credentials, rawBody, headers, context) {
    const key = credentials.webhookSignatureKey;
    const given = headers.get(SQUARE_SIGNATURE_HEADER);
    // Without every key a verified payment couldn't be read, so take nothing.
    if (!key || !credentials.accessToken || !credentials.locationId || !squareBaseUrl(credentials.environment) || !context?.webhookUrl) return false;
    // A SHA-256 digest is 32 bytes: 43 base64 characters and one "=".
    if (!given || !/^[A-Za-z0-9+/]{43}=$/.test(given)) return false;
    const expected = Buffer.from(squareSignature(key, context.webhookUrl, rawBody), "base64");
    const actual = Buffer.from(given, "base64");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  },

  async parseWebhook() {
    // Part 2 of #133; the adapter is not registered until Part 3.
    throw new Error("Square webhooks are not read yet.");
  },

  async refund() {
    // Part 2 of #133.
    throw new Error("Square refunds are not available yet.");
  },
};
