// Takes a processor's webhook (P1-07, docs/specs/payments-core.md). The route is public, so the
// order matters: rate limit, size limit, signature over the raw bytes, and only then parse and
// record. Nothing here logs a body, a header value or a credential. Server code only.
import { withClub } from "../../db/index.ts";
import { notifyApplicant } from "../membership/notify.ts";
import { readSetting } from "../settings/index.ts";
import { webhookUrlFor, type PaymentProvider } from "./provider.ts";
import { PaymentRecordError, providerEvent, recordEvent, type ProviderEvent } from "./record.ts";

export const MAX_BODY_BYTES = 256 * 1024;
export const RATE_LIMIT = { requests: 60, windowMs: 60_000 };

/**
 * Fixed-window counts per key, kept in memory per process like the sign-in rate limit. Expired
 * windows are swept at most once a window; when the map is full a new key is refused, so a flood
 * of made-up addresses can't grow it or make each request scan it.
 */
export function createRateLimiter({ requests, windowMs } = RATE_LIMIT, now = Date.now, maxKeys = 10_000) {
  const windows = new Map<string, { start: number; count: number }>();
  let lastSweep = now();
  return (key: string): boolean => {
    const at = now();
    if (at - lastSweep >= windowMs) {
      lastSweep = at;
      for (const [k, w] of windows) if (at - w.start >= windowMs) windows.delete(k);
    }
    const current = windows.get(key);
    if (!current || at - current.start >= windowMs) {
      if (!current && windows.size >= maxKeys) return false;
      windows.set(key, { start: at, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= requests;
  };
}

const defaultLimiter = createRateLimiter();

export type WebhookOptions = {
  /** The install's club, looked up only once the request passed the rate and size limits. */
  clubId: () => Promise<string | null>;
  providers: Readonly<Record<string, PaymentProvider>>;
  allow?: (key: string) => boolean;
  /** Tells an applicant their application was approved by this payment; notifyApplicant unless a test replaces it. */
  notifyApproved?: (clubId: string, applicationId: string) => Promise<unknown>;
};

const empty = (status: number) => new Response(null, { status });

function clientAddress(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

// Reads at most MAX_BODY_BYTES; null when the body is larger.
async function readLimited(request: Request): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Handles POST /api/payments/<providerName>/webhook for the club. */
export async function handleWebhook(request: Request, providerName: string, options: WebhookOptions): Promise<Response> {
  const provider = Object.hasOwn(options.providers, providerName) ? options.providers[providerName] : undefined;
  if (!provider) return empty(404);
  if (!(options.allow ?? defaultLimiter)(`${providerName}:${clientAddress(request)}`)) return empty(429);
  const body = await readLimited(request);
  if (!body) return empty(413);

  const failed = (what: string, error: unknown, status: number) => {
    console.warn(`A ${providerName} webhook ${what}:`, error instanceof Error ? error.name : "unknown error");
    return empty(status);
  };

  let clubId: string | null;
  let credentials: Readonly<Record<string, string>> | undefined;
  let verified: boolean;
  try {
    clubId = await options.clubId();
    if (!clubId) return empty(404);
    const id = clubId;
    const [all, address] = await withClub(id, async (tx) => [await readSetting(tx, id, "payments.credentials"), await readSetting(tx, id, "club.address")] as const);
    credentials = Object.hasOwn(all, providerName) ? all[providerName] : undefined;
    if (!credentials || Object.keys(credentials).length === 0) return empty(404);
    // The address the settings screen showed, not one built from the request's Host header.
    verified = await provider.verifyWebhook(credentials, body, request.headers, { webhookUrl: webhookUrlFor(address, providerName) });
  } catch (error) {
    return failed("could not be checked", error, 500);
  }
  // No log line for a bad signature: anyone can send one, and the status is in the access log.
  if (!verified) return empty(400);

  let event: ProviderEvent;
  try {
    event = providerEvent.parse(await provider.parseWebhook(credentials, body));
  } catch (error) {
    return failed("was verified but could not be read", error, 400);
  }
  const approved: string[] = [];
  try {
    await withClub(clubId, (tx) => recordEvent(tx, providerName, event, { onApproved: (id) => approved.push(id) }));
  } catch (error) {
    // Not 2xx, so the processor sends it again later, such as a refund that arrived before its payment.
    return failed("was not recorded", error, error instanceof PaymentRecordError ? 409 : 500);
  }
  // After the commit, as the approvals queue does. The payment is stored either way, so a failed email still answers 200.
  const notify = options.notifyApproved ?? ((club: string, id: string) => notifyApplicant(club, id, "approved"));
  for (const id of approved) await notify(clubId, id).catch((error: unknown) => failed("approved an application but the applicant could not be emailed", error, 200));
  return empty(200);
}
