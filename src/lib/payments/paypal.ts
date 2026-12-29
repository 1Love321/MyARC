// The PayPal adapter (P1-06, P1-07, docs/specs/paypal-payments.md): PayPal's hosted checkout in
// the club's own PayPal business account, and its webhooks, through PayPal's REST API with fetch
// (ADR 0028). The payer pays on PayPal's page, so no card data reaches the app. Server code only;
// nothing here logs a body, a token or a key.
import { createHash } from "node:crypto";
import type { CredentialField, PaymentProvider, ProviderCredentials } from "./provider.ts";

/** The transmission headers PayPal signs a webhook with, as the verification call names them. */
const TRANSMISSION = {
  auth_algo: "paypal-auth-algo",
  cert_url: "paypal-cert-url",
  transmission_id: "paypal-transmission-id",
  transmission_sig: "paypal-transmission-sig",
  transmission_time: "paypal-transmission-time",
} as const;
export const PAYPAL_HEADERS: readonly string[] = Object.values(TRANSMISSION);

const BASE_URLS: Readonly<Record<string, string>> = { sandbox: "https://api-m.sandbox.paypal.com", live: "https://api-m.paypal.com" };
const TIMEOUT_MS = 20_000;
// PayPal treats these as having no minor unit; the app's amounts are cents, so it takes none of them.
const NO_CENTS = new Set(["HUF", "JPY", "TWD"]);
const CUSTOM_ID_MAX = 127;

/** For tests: where calls go instead of PayPal's API. */
let baseUrlOverride: string | undefined;
export function setPayPalBaseUrlForTests(value: string | undefined): void {
  baseUrlOverride = value;
  tokens.clear();
}

/** PayPal answered with a status the caller handles. */
export class PayPalError extends Error {
  override name = "PayPalError";
  constructor(readonly status: number) {
    super(`PayPal answered ${status}.`);
  }
}

/** PayPal gave no access token: the keys, not the request, are the problem. */
export class PayPalTokenError extends PayPalError {
  override name = "PayPalTokenError";
}

/** PayPal's API address for a saved environment, or undefined for any other value. */
export function paypalBaseUrl(environment: string | undefined): string | undefined {
  return environment && Object.hasOwn(BASE_URLS, environment) ? BASE_URLS[environment] : undefined;
}

type Keys = { clientId: string; clientSecret: string; base: string };

function keysOf(credentials: ProviderCredentials): Keys {
  const { clientId, clientSecret, webhookId, environment } = credentials;
  const base = paypalBaseUrl(environment);
  // Without the webhook ID no payment could be verified, so nothing starts without it.
  if (!clientId || !clientSecret || !webhookId || !base) throw new Error("The PayPal keys are not set.");
  return { clientId, clientSecret, base: baseUrlOverride ?? base };
}

const tokens = new Map<string, { token: string; expiresAt: number }>();
const tokenKey = ({ base, clientId, clientSecret }: Keys) => createHash("sha256").update(`${base}\n${clientId}\n${clientSecret}`).digest("hex");

async function call(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

async function requestToken(keys: Keys): Promise<{ token: string; expiresAt: number }> {
  const response = await call(`${keys.base}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${keys.clientId}:${keys.clientSecret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) throw new PayPalTokenError(response.status);
  const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string" || typeof body.expires_in !== "number") throw new Error("PayPal sent no access token.");
  // Kept until a minute before PayPal says it expires.
  return { token: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 };
}

async function accessToken(keys: Keys): Promise<string> {
  const key = tokenKey(keys);
  const kept = tokens.get(key);
  if (kept && kept.expiresAt > Date.now()) return kept.token;
  const fresh = await requestToken(keys);
  tokens.set(key, fresh);
  return fresh.token;
}

/** Calls PayPal's API with an access token; the body is a JSON string. Throws PayPalError for a non-2xx answer. */
async function api(keys: Keys, method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await call(`${keys.base}${path}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken(keys)}`, "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body }),
  });
  // A token PayPal no longer accepts is dropped, so the next call asks for a new one.
  if (response.status === 401) tokens.delete(tokenKey(keys));
  if (!response.ok) throw new PayPalError(response.status);
  return response.json();
}

// True for a known currency with exactly two decimal places.
function hasCents(code: string): boolean {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits === 2 && Intl.supportedValuesOf("currency").includes(code);
  } catch {
    return false;
  }
}

/** Cents as PayPal's decimal string, for a currency with two decimal places. */
export function toPayPalAmount(cents: number, currency: string): { currency_code: string; value: string } {
  const code = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || NO_CENTS.has(code) || !hasCents(code)) throw new Error("PayPal amounts are taken only in a currency with cents.");
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("The amount must be a positive whole number of cents.");
  return { currency_code: code, value: `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}` };
}

const credentialFields: readonly CredentialField[] = [
  { key: "clientId", pattern: /^[A-Za-z0-9_-]{16,128}$/ },
  { key: "clientSecret", pattern: /^[A-Za-z0-9_-]{16,128}$/ },
  { key: "webhookId", pattern: /^[A-Z0-9]{8,40}$/ },
  { key: "environment", pattern: /^(sandbox|live)$/ },
];

// A body that is one JSON object can be spliced into the verification request without adding
// keys of its own. This checks its form only; nothing in it is used before PayPal verifies it.
function isOneObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

export const paypalProvider: PaymentProvider = {
  name: "paypal",
  credentialFields,

  // A token needs a valid client ID and secret and moves no money; each webhook checks the webhook ID.
  async testConnection(credentials) {
    try {
      await requestToken(keysOf(credentials));
      return { ok: true };
    } catch (error) {
      if (error instanceof PayPalError) return { ok: false, reason: error.status === 401 ? "rejected" : error.status >= 500 ? "unreachable" : "failed" };
      if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")) return { ok: false, reason: "unreachable" };
      return { ok: false, reason: "failed" };
    }
  },

  async createCheckout(credentials, request) {
    const amount = toPayPalAmount(request.amountCents, request.currency);
    // PayPal copies custom_id to the capture, so the payer and purpose come back with the payment.
    if (request.payerPersonId?.includes("|") || request.purposeType.includes("|")) throw new Error("The payer and purpose type can't contain |.");
    const customId = `${request.payerPersonId ?? ""}|${request.purposeType}|${request.purposeId ?? ""}`;
    if (customId.length > CUSTOM_ID_MAX) throw new Error("The payer and purpose don't fit in PayPal's custom ID.");
    const keys = keysOf(credentials);
    const order = (await api(
      keys,
      "POST",
      "/v2/checkout/orders",
      JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [{ amount, description: request.description.slice(0, 127), custom_id: customId }],
        payment_source: {
          paypal: { experience_context: { return_url: request.successUrl, cancel_url: request.cancelUrl, user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING" } },
        },
      }),
    )) as { id?: unknown; links?: { rel?: unknown; href?: unknown }[] };
    const link = order.links?.find((l) => l.rel === "payer-action") ?? order.links?.find((l) => l.rel === "approve");
    if (typeof order.id !== "string" || typeof link?.href !== "string") throw new Error("PayPal returned an order without an approval address.");
    return { url: link.href, providerCheckoutId: order.id };
  },

  // PayPal's postback method: PayPal checks the signature over the event as it was sent.
  async verifyWebhook(credentials, rawBody, headers) {
    const webhookId = credentials.webhookId;
    const fields: Record<string, string> = {};
    for (const [field, header] of Object.entries(TRANSMISSION)) {
      const value = headers.get(header);
      if (!value) return false;
      fields[field] = value;
    }
    if (!webhookId || !credentials.clientId || !credentials.clientSecret || !paypalBaseUrl(credentials.environment)) return false;
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
    } catch {
      return false;
    }
    if (!isOneObject(text)) return false;
    // The event goes in as the exact text PayPal sent, after the other fields.
    const request = `${JSON.stringify({ ...fields, webhook_id: webhookId }).slice(0, -1)},"webhook_event":${text}}`;
    try {
      const answer = (await api(keysOf(credentials), "POST", "/v1/notifications/verify-webhook-signature", request)) as { verification_status?: unknown };
      return answer.verification_status === "SUCCESS";
    } catch (error) {
      // PayPal refusing the request itself (bad fields) is a refusal; any other failure is thrown so PayPal retries.
      if (error instanceof PayPalError && !(error instanceof PayPalTokenError) && error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 429) return false;
      throw error;
    }
  },

  async parseWebhook() {
    // Part 2 of #134; the adapter is not registered until then.
    throw new Error("PayPal webhooks are not read yet.");
  },

  async refund() {
    // Part 2 of #134.
    throw new Error("PayPal refunds are not available yet.");
  },
};
