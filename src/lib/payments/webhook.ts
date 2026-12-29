// Takes a processor's webhook (P1-07, docs/specs/payments-core.md). The route is public, so the
// order matters: rate limit, size limit, signature over the raw bytes, and only then parse and
// record. Nothing here logs a body, a header value or a credential. Server code only.
import { withClub } from "../../db/index.ts";
import { readSetting } from "../settings/index.ts";
import type { PaymentProvider } from "./provider.ts";
import { PaymentRecordError, recordEvent } from "./record.ts";

export const MAX_BODY_BYTES = 256 * 1024;
export const RATE_LIMIT = { requests: 60, windowMs: 60_000 };

/** Fixed-window counts per key, kept in memory per process like the sign-in rate limit. */
export function createRateLimiter({ requests, windowMs } = RATE_LIMIT, now = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const at = now();
    if (windows.size > 10_000) for (const [k, w] of windows) if (at - w.start >= windowMs) windows.delete(k);
    const current = windows.get(key);
    if (!current || at - current.start >= windowMs) {
      windows.set(key, { start: at, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= requests;
  };
}

const defaultLimiter = createRateLimiter();

export type WebhookOptions = {
  clubId: string;
  providers: Readonly<Record<string, PaymentProvider>>;
  allow?: (key: string) => boolean;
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

  const { clubId } = options;
  const all = await withClub(clubId, (tx) => readSetting(tx, clubId, "payments.credentials"));
  const credentials = Object.hasOwn(all, providerName) ? all[providerName] : undefined;
  if (!credentials) return empty(404);
  if (!(await provider.verifyWebhook(credentials, body, request.headers))) {
    console.warn(`A ${providerName} webhook was refused: the signature did not verify.`);
    return empty(400);
  }

  let event;
  try {
    event = await provider.parseWebhook(credentials, body);
  } catch (error) {
    console.warn(`A verified ${providerName} webhook could not be read:`, error instanceof Error ? error.name : "unknown error");
    return empty(400);
  }
  try {
    await withClub(clubId, (tx) => recordEvent(tx, providerName, event));
    return empty(200);
  } catch (error) {
    // Not 2xx, so the processor sends it again later, such as a refund that arrived before its payment.
    console.warn(`A ${providerName} webhook was not recorded:`, error instanceof Error ? error.name : "unknown error");
    return empty(error instanceof PaymentRecordError ? 409 : 500);
  }
}
