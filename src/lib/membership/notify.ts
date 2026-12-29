// Emails about applications (P1-04, P1-05, docs/specs/approvals.md): approvers hear about each
// application waiting for them, and applicants get a link to their status page. Relative imports
// only, because the worker runs the approver job without the @/ alias.
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { EmailNotConfiguredError, sendEmail, type EmailTemplate } from "../email/index.ts";
import { scheduleJob, type JobHandler, type RetryPolicy } from "../jobs/index.ts";
import { deriveKey } from "../secrets/index.ts";
import { getSetting, readSetting } from "../settings/index.ts";

export const NOTIFY_APPROVERS_JOB = "application.notify-approvers";
export const NOTIFY_APPROVERS_RETRY: RetryPolicy = { limit: 3, delaySeconds: 60 };
/** Every 2 minutes, so approvers hear about a waiting application soon after it starts waiting. */
export const NOTIFY_APPROVERS_CRON = "*/2 * * * *";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The key in an application's status link: an HMAC of the club and application, so nothing is stored. */
export function applicationStatusKey(clubId: string, applicationId: string): string {
  return createHmac("sha256", deriveKey("myarc:application-status")).update(`${clubId}:${applicationId}`).digest("base64url");
}

/** True when key is the application's status key; compared in constant time. */
export function checkApplicationStatusKey(clubId: string, applicationId: string, key: unknown): boolean {
  if (typeof key !== "string" || !UUID.test(applicationId)) return false;
  const expected = Buffer.from(applicationStatusKey(clubId, applicationId));
  const given = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The full address of the applicant's status page, on the club's address. */
export async function applicationStatusUrl(clubId: string, applicationId: string): Promise<string> {
  const url = new URL(`/join/status/${applicationId}`, await getSetting(clubId, "club.address"));
  url.searchParams.set("key", applicationStatusKey(clubId, applicationId));
  return url.toString();
}

/** Email addresses of everyone holding membership.approve: directly, or through a position they hold today. */
export async function approverEmails(tx: ClubTransaction): Promise<string[]> {
  const { rows } = await tx.execute<{ email: string }>(sql`
    with club as (select nullif(current_setting('app.club_id', true), '')::uuid as id),
    grants as (
      select g.person_id, g.position_id from role_grant g
      join role_permission p on p.club_id = g.club_id and p.role_id = g.role_id
      where g.club_id = (select id from club) and p.permission = 'membership.approve'
    ),
    approvers as (
      select person_id from grants where person_id is not null
      union
      select t.person_id from position_term t join grants g on g.position_id = t.position_id
      where t.club_id = (select id from club) and t.start_date <= current_date and (t.end_date is null or t.end_date > current_date)
    )
    select distinct lower(p.email) as email from person p join approvers a on a.person_id = p.id
    where p.club_id = (select id from club) and coalesce(p.email, '') <> ''
    order by email`);
  return rows.map((row) => row.email);
}

/**
 * Emails approvers once about each application waiting for approval and not yet announced, then
 * marks it. Returns how many were announced. With no email set up, or no approver with an email
 * address, it announces nothing, so they go out once there is.
 */
export async function notifyApprovers(tx: ClubTransaction, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ id: string; name: string; type: string }>(sql`
    select a.id, a.name, t.name as type from application a
    join membership_type t on t.club_id = a.club_id and t.id = a.membership_type_id
    where a.club_id = ${clubId} and a.status = 'waiting_for_approval' and a.approvers_notified_at is null
    order by a.submitted_at, a.id
    for update of a skip locked`);
  if (rows.length === 0) return 0;
  const to = await approverEmails(tx);
  if (to.length === 0) return 0;
  const clubName = await clubNameOf(tx, clubId);
  const address = await readSetting(tx, clubId, "club.address");
  let sent = 0;
  for (const row of rows) {
    // Marked first: if queueing the email fails, the job's transaction rolls this back and it retries.
    await tx.execute(sql`update application set approvers_notified_at = now() where club_id = ${clubId} and id = ${row.id}`);
    const queueUrl = new URL(`/membership/approvals/${row.id}`, address).toString();
    const queued = await queue(clubId, { to, template: "applicationWaiting", values: { clubName, applicantName: row.name, typeName: row.type, queueUrl } });
    if (!queued) {
      await tx.execute(sql`update application set approvers_notified_at = null where club_id = ${clubId} and id = ${row.id}`);
      return sent;
    }
    sent++;
  }
  return sent;
}

/** What the applicant hears about: a request for information, a message, or the decision. */
export type ApplicantNotice = "needsInformation" | "message" | "approved" | "rejected";
const APPLICANT_TEMPLATES: Record<ApplicantNotice, EmailTemplate> = {
  needsInformation: "applicationNeedsInformation",
  message: "applicationMessage",
  approved: "applicationApproved",
  rejected: "applicationRejected",
};

/** Emails the applicant a link to their status page. False, sending nothing, when the club has no email set up. */
export async function notifyApplicant(tx: ClubTransaction, clubId: string, applicationId: string, notice: ApplicantNotice): Promise<boolean> {
  const { rows } = await tx.execute<{ name: string; email: string }>(
    sql`select name, email from application where club_id = ${clubId} and id = ${applicationId}`,
  );
  const applicant = rows[0];
  if (!applicant) return false;
  const values = { clubName: await clubNameOf(tx, clubId), name: applicant.name, statusUrl: await applicationStatusUrl(clubId, applicationId) };
  return queue(clubId, { to: applicant.email, template: APPLICANT_TEMPLATES[notice], values });
}

async function clubNameOf(tx: ClubTransaction, clubId: string): Promise<string> {
  const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
  return rows[0]?.name ?? "";
}

async function queue(clubId: string, email: Parameters<typeof sendEmail>[1]): Promise<boolean> {
  try {
    await sendEmail(clubId, email);
    return true;
  } catch (error) {
    if (error instanceof EmailNotConfiguredError) return false;
    throw error;
  }
}

/** The worker's handler: announces the club's waiting applications. */
export const notifyApproversJob: JobHandler<unknown> = async ({ clubId, tx }) => {
  await notifyApprovers(tx, clubId);
};

/** Schedules the approver emails for a club every 2 minutes. */
export async function scheduleApproverEmails(clubId: string): Promise<void> {
  await scheduleJob(clubId, NOTIFY_APPROVERS_JOB, NOTIFY_APPROVERS_CRON, {});
}
