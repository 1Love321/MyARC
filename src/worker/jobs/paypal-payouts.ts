// The daily PayPal payouts job (P1-07, docs/specs/paypal-payments.md, Part 3): PayPal sends no
// webhook when money moves to the club's bank, so the job reads PayPal's transaction report.
import { listClubIds } from "../../db/operator.ts";
import { scheduleJob, type JobHandler, type RetryPolicy } from "../../lib/jobs/index.ts";
import { listPayPalPayouts, paypalProvider } from "../../lib/payments/paypal.ts";
import { recordEvent } from "../../lib/payments/record.ts";
import { getSetting, readSetting } from "../../lib/settings/index.ts";

export const PAYPAL_PAYOUTS_JOB = "payments.paypal-payouts";
// Fifty report pages at up to 20 seconds each can pass pg-boss's default 15 minutes.
export const PAYPAL_PAYOUTS_RETRY: RetryPolicy = { limit: 3, delaySeconds: 15 * 60, backoff: true, expireSeconds: 30 * 60 };
/** Daily at 05:15 in the club's time zone. */
export const PAYPAL_PAYOUTS_CRON = "15 5 * * *";
/** Each run looks back a week, so a few missed runs or a late report lose nothing. */
const LOOK_BACK_MS = 7 * 24 * 60 * 60 * 1000;

export function createPayPalPayoutsHandler(options: { now?: () => Date } = {}): JobHandler<unknown> {
  const now = options.now ?? (() => new Date());
  return async ({ clubId, tx }) => {
    const all = await readSetting(tx, clubId, "payments.credentials");
    const credentials = Object.hasOwn(all, "paypal") ? all.paypal : undefined;
    // Nothing to read until every key is saved.
    if (!credentials || !paypalProvider.credentialFields.every(({ key }) => credentials[key])) return;
    const to = now();
    // PayPal is asked before anything is written, so the transaction isn't held open on a write.
    const { payouts, skipped } = await listPayPalPayouts(credentials, new Date(to.getTime() - LOOK_BACK_MS), to);
    let recorded = 0;
    for (const event of payouts) if ((await recordEvent(tx, "paypal", event)) === "recorded") recorded++;
    console.log(`PayPal payouts read: ${payouts.length} transfers to the bank, ${recorded} new.`);
    if (skipped > 0) console.warn(`PayPal payouts: ${skipped} transfers could not be read and were skipped.`);
  };
}

export const paypalPayoutsJob = createPayPalPayoutsHandler();

/** Schedules the daily job for the first club. False while there is no club. */
export async function schedulePayPalPayouts(clubId?: string): Promise<boolean> {
  clubId ??= (await listClubIds())[0];
  if (!clubId) return false;
  await scheduleJob(clubId, PAYPAL_PAYOUTS_JOB, PAYPAL_PAYOUTS_CRON, {}, await getSetting(clubId, "club.timeZone"));
  return true;
}
