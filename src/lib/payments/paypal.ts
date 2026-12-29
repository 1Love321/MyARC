// The PayPal adapter (P1-06, P1-07, docs/specs/paypal-payments.md): PayPal's hosted checkout in
// the club's own PayPal business account, and its webhooks, through PayPal's REST API with fetch
// (ADR 0028). The payer pays on PayPal's page, so no card data reaches the app. Server code only;
// nothing here logs a body, a token or a key.
import { createHash } from "node:crypto";
import type { CredentialField, PaymentProvider, ProviderCredentials } from "./provider.ts";
import type { ProviderEvent } from "./record.ts";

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
  readonly status: number;
  constructor(status: number) {
    super(`PayPal answered ${status}.`);
    this.status = status;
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

type Money = { currency_code?: unknown; value?: unknown };
type Link = { rel?: unknown; href?: unknown };
type Capture = {
  id?: unknown;
  status?: unknown;
  custom_id?: unknown;
  create_time?: unknown;
  amount?: Money;
  seller_receivable_breakdown?: { gross_amount?: Money; paypal_fee?: Money };
};
type Refund = { id?: unknown; status?: unknown; create_time?: unknown; amount?: Money; links?: Link[]; seller_payable_breakdown?: { gross_amount?: Money; paypal_fee?: Money } };
type Event = { id?: unknown; event_type?: unknown; resource?: Record<string, unknown> };

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new Error(`PayPal sent no ${what}.`);
  return value;
};
const time = (value: unknown): Date => {
  const at = new Date(text(value, "time"));
  if (Number.isNaN(at.getTime())) throw new Error("PayPal sent a time that isn't one.");
  return at;
};

/** PayPal's decimal string as cents, in a currency with two decimal places. */
export function fromPayPalAmount(money: Money | undefined): { cents: number; currency: string } {
  const currency = text(money?.currency_code, "currency");
  const match = typeof money?.value === "string" ? /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(money.value) : null;
  if (!match || !/^[A-Z]{3}$/.test(currency) || NO_CENTS.has(currency) || !hasCents(currency)) throw new Error("PayPal sent an amount that isn't in cents.");
  return { cents: Number(match[1]) * 100 + Number((match[2] ?? "0").padEnd(2, "0")), currency };
}

// custom_id is "payer|purposeType|purposeId"; a capture without it (such as one from a button the
// club built itself) is recorded with purpose type "other".
function purposeOf(customId: unknown): { payerPersonId: string | null; purposeType: string; purposeId: string | null } {
  const parts = typeof customId === "string" ? customId.split("|") : [];
  if (parts.length < 3 || !parts[1]) return { payerPersonId: null, purposeType: "other", purposeId: null };
  const [payer, purposeType, ...rest] = parts;
  const purposeId = rest.join("|");
  return { payerPersonId: payer || null, purposeType: purposeType!, purposeId: purposeId || null };
}

async function paymentFrom(keys: Keys, event: Event, eventId: string, type: string, sent: Capture): Promise<ProviderEvent> {
  if (sent.status !== "COMPLETED") return { kind: "ignored", eventId, type };
  const captureId = text(sent.id, "capture ID");
  // The webhook should carry the fee; if it doesn't, PayPal's own copy of the capture is asked.
  const capture = sent.seller_receivable_breakdown
    ? sent
    : ((await api(keys, "GET", `/v2/payments/captures/${encodeURIComponent(captureId)}`)) as Capture);
  const breakdown = capture.seller_receivable_breakdown;
  // Not known yet: fail, so PayPal sends the webhook again later.
  if (!breakdown) throw new Error("The capture has no fee yet.");
  const gross = fromPayPalAmount(breakdown.gross_amount);
  // A breakdown without a fee is a capture PayPal took no fee on.
  const fee = breakdown.paypal_fee ? fromPayPalAmount(breakdown.paypal_fee) : { cents: 0, currency: gross.currency };
  if (fee.currency !== gross.currency) throw new Error("PayPal's fee is in another currency than the payment.");
  return {
    kind: "payment",
    eventId,
    type,
    providerPaymentId: captureId,
    grossCents: gross.cents,
    feeCents: fee.cents,
    currency: gross.currency,
    paidAt: time(capture.create_time ?? sent.create_time),
    ...purposeOf(capture.custom_id ?? sent.custom_id),
  };
}

function refundFrom(eventId: string, type: string, sent: Refund): ProviderEvent {
  if (sent.status !== "COMPLETED") return { kind: "ignored", eventId, type };
  // The refund's "up" link is the capture it belongs to.
  const up = sent.links?.find((link) => link.rel === "up")?.href;
  const captureId = typeof up === "string" ? /\/v2\/payments\/captures\/([^/?#]+)$/.exec(up)?.[1] : undefined;
  if (!captureId) throw new Error("PayPal sent a refund without its capture.");
  const breakdown = sent.seller_payable_breakdown;
  const amount = fromPayPalAmount(breakdown?.gross_amount ?? sent.amount);
  const feeReturned = breakdown?.paypal_fee ? fromPayPalAmount(breakdown.paypal_fee) : { cents: 0, currency: amount.currency };
  if (feeReturned.currency !== amount.currency) throw new Error("PayPal's returned fee is in another currency than the refund.");
  return {
    kind: "refund",
    eventId,
    type,
    providerPaymentId: decodeURIComponent(captureId),
    providerRefundId: text(sent.id, "refund ID"),
    amountCents: amount.cents,
    feeReturnedCents: feeReturned.cents,
    refundedAt: time(sent.create_time),
  };
}

// Captures an approved order. The request ID comes from the order, so a repeated webhook captures once.
async function capture(keys: Keys, order: Record<string, unknown>): Promise<void> {
  const orderId = text(order.id, "order ID");
  try {
    await api(keys, "POST", `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, "{}", { "paypal-request-id": `capture-${orderId}` });
  } catch (error) {
    // 422 is PayPal declining the capture, including an order it already captured: nothing to retry.
    if (error instanceof PayPalError && !(error instanceof PayPalTokenError) && error.status === 422) return;
    throw error;
  }
}

// Transfers from the PayPal balance to the bank in PayPal's transaction report (not verified):
// T0400 general withdrawal, T0401 automatic withdrawal, T0403 withdrawal to a bank account.
const TRANSFER_CODES = new Set(["T0400", "T0401", "T0403"]);
const REPORT_PAGES_MAX = 50;
type Transaction = { transaction_id?: unknown; transaction_event_code?: unknown; transaction_initiation_date?: unknown; transaction_amount?: Money; transaction_status?: unknown };
// "2026-12-27T15:00:00+0000" as PayPal writes it.
const reportTime = (value: unknown) => time(typeof value === "string" ? value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2") : value);
const reportDate = (at: Date) => `${at.toISOString().slice(0, 19)}Z`;

/**
 * The completed transfers to the club's bank between from and to in PayPal's transaction report,
 * as payout events: PayPal sends no webhook for them. The transaction ID is the event and payout ID,
 * so seeing a transfer again records nothing new.
 */
export async function listPayPalPayouts(credentials: ProviderCredentials, from: Date, to: Date): Promise<{ payouts: ProviderEvent[]; skipped: number }> {
  const keys = keysOf(credentials);
  const events: ProviderEvent[] = [];
  let skipped = 0;
  for (let page = 1; page <= REPORT_PAGES_MAX; page++) {
    const query = new URLSearchParams({ start_date: reportDate(from), end_date: reportDate(to), fields: "transaction_info", page_size: "500", page: String(page) });
    const report = (await api(keys, "GET", `/v1/reporting/transactions?${query}`)) as { transaction_details?: { transaction_info?: Transaction }[]; total_pages?: unknown };
    for (const { transaction_info: info } of report.transaction_details ?? []) {
      if (!info || !TRANSFER_CODES.has(info.transaction_event_code as string) || info.transaction_status !== "S") continue;
      try {
        const id = text(info.transaction_id, "transaction ID");
        const money = info.transaction_amount;
        // The report shows money leaving the balance for the bank as a negative amount, and a payout
        // is positive; money coming back from the bank is a negative payout.
        const leaving = typeof money?.value === "string" && money.value.startsWith("-");
        const amount = fromPayPalAmount({ ...money, value: leaving ? (money.value as string).slice(1) : money?.value });
        if (amount.cents === 0) continue;
        events.push({ kind: "payout", eventId: `transaction:${id}`, type: `transaction.${info.transaction_event_code as string}`, providerPayoutId: id, amountCents: leaving ? amount.cents : -amount.cents, currency: amount.currency, arrivedAt: reportTime(info.transaction_initiation_date) });
      } catch {
        // One unreadable transaction doesn't hold up the others; the job reports how many it skipped.
        skipped++;
      }
    }
    if (typeof report.total_pages !== "number" || page >= report.total_pages) break;
  }
  return { payouts: events, skipped };
}

const credentialFields: readonly CredentialField[] = [
  { key: "clientId", pattern: /^[A-Za-z0-9_-]{16,128}$/ },
  { key: "clientSecret", pattern: /^[A-Za-z0-9_-]{16,128}$/ },
  { key: "webhookId", pattern: /^[A-Z0-9]{8,40}$/ },
  // Not secret: the screen shows which one is saved, so a club can see whether it takes real payments.
  { key: "environment", pattern: /^(sandbox|live)$/, choices: ["live", "sandbox"] },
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

  async parseWebhook(credentials, rawBody) {
    const event = JSON.parse(Buffer.from(rawBody).toString("utf8")) as Event;
    const eventId = text(event.id, "event ID");
    const type = text(event.event_type, "event type");
    const resource = event.resource ?? {};
    switch (type) {
      case "CHECKOUT.ORDER.APPROVED":
        if (resource.intent === "CAPTURE") await capture(keysOf(credentials), resource);
        return { kind: "ignored", eventId, type };
      case "PAYMENT.CAPTURE.COMPLETED":
        return paymentFrom(keysOf(credentials), event, eventId, type, resource as Capture);
      case "PAYMENT.CAPTURE.REFUNDED":
        return refundFrom(eventId, type, resource as Refund);
      default:
        return { kind: "ignored", eventId, type };
    }
  },

  async refund(credentials, request) {
    const keys = keysOf(credentials);
    const path = `/v2/payments/captures/${encodeURIComponent(request.providerPaymentId)}`;
    // PayPal needs the currency with the amount; the capture has it.
    const { currency } = fromPayPalAmount(((await api(keys, "GET", path)) as Capture).amount);
    const refund = (await api(keys, "POST", `${path}/refund`, JSON.stringify({ amount: toPayPalAmount(request.amountCents, currency) }), {
      "paypal-request-id": request.idempotencyKey,
    })) as Refund;
    return { providerRefundId: text(refund.id, "refund ID") };
  },
};
