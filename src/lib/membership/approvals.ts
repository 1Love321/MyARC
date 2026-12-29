// Approval modes and approving applications (P1-04, P1-05, docs/specs/approvals.md). Every
// function runs inside the caller's withClub transaction, so an approval and the person, record,
// household and term it creates commit or roll back together.
import { and, eq, sql } from "drizzle-orm";
import { application, LICENSE_CLASSES, memberRecord, membershipType, person, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";
import { readSetting } from "@/lib/settings";
import { ApplicationError, changeApplicationStatus, type ApplicationStatus } from "./applications.ts";
import { createHousehold, MembershipError } from "./households.ts";
import { createMembershipTerm } from "./members.ts";
import { updateMemberRecord, type LicenseClass } from "./record.ts";
import { clubDate } from "./terms.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPROVABLE: readonly ApplicationStatus[] = ["submitted", "waiting_for_payment", "waiting_for_approval"];

// The form's license class is free text; the member record takes an FCC class code.
const CLASS_NAMES: Record<string, LicenseClass> = {
  technician: "T",
  general: "G",
  "amateur extra": "E",
  extra: "E",
  advanced: "A",
  novice: "N",
  "technician plus": "P",
};

/** The FCC class code a license class from the form names, or null. */
export function licenseClassCode(text: string | null): LicenseClass | null {
  const value = text?.trim() ?? "";
  const code = value.toUpperCase();
  if ((LICENSE_CLASSES as readonly string[]).includes(code)) return code as LicenseClass;
  return CLASS_NAMES[value.toLowerCase()] ?? null;
}

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as club_id`);
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Approvals must run inside withClub");
  return clubId;
}

async function lockApplication(tx: ClubTransaction, clubId: string, id: string) {
  const [found] = UUID.test(id)
    ? await tx
        .select({ app: application, type: membershipType })
        .from(application)
        .innerJoin(membershipType, and(eq(membershipType.clubId, application.clubId), eq(membershipType.id, application.membershipTypeId)))
        .where(and(eq(application.clubId, clubId), eq(application.id, id)))
        .for("update", { of: application })
    : [];
  if (!found) throw new ApplicationError("id", "notFound", "The application is not in this club");
  return found;
}

/** Gross payments for the application less their refunds, in cents. */
export async function applicationPaidCents(tx: ClubTransaction, id: string): Promise<number> {
  if (!UUID.test(id)) return 0;
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<{ paid: string }>(sql`
    select coalesce(sum(p.gross_cents), 0) - coalesce((
      select sum(r.amount_cents) from refund r
      join payment q on q.club_id = r.club_id and q.id = r.payment_id
      where q.club_id = ${clubId} and q.purpose_type = 'application' and q.purpose_id = ${id}
    ), 0) as paid
    from payment p
    where p.club_id = ${clubId} and p.purpose_type = 'application' and p.purpose_id = ${id}`);
  return Number(rows[0]?.paid ?? 0);
}

/**
 * Approves an application and creates the member: a person, their member record, a household
 * when the type allows households, and an active term from today. Returns the person's ID.
 */
export async function approveApplication(tx: ClubTransaction, actor: string, id: string, options: { message?: string } = {}): Promise<string> {
  const clubId = await currentClub(tx);
  const { app, type } = await lockApplication(tx, clubId, id);
  if (!APPROVABLE.includes(app.status)) throw new ApplicationError("status", "notAllowed", `An application can't be approved from ${app.status}`);
  if (type.retiredAt) throw new ApplicationError("membershipTypeId", "retired", "The membership type is no longer offered");
  if (app.callSign) {
    const [taken] = await tx
      .select({ id: memberRecord.id })
      .from(memberRecord)
      .where(and(eq(memberRecord.clubId, clubId), eq(memberRecord.callSign, app.callSign)));
    if (taken) throw new ApplicationError("callSign", "taken", "Another person has this call sign");
  }
  await changeApplicationStatus(tx, actor, id, "approved", { message: options.message ?? "" });
  const [created] = await tx.insert(person).values({ clubId, name: app.name, email: app.email }).returning({ id: person.id });
  const personId = created!.id;
  // The application holds the details; the audit entry points at it rather than copy them.
  await recordAudit(tx, { actor, action: "person.create", targetType: "person", targetId: personId, after: { applicationId: id } });
  const licenseClass = licenseClassCode(app.licenseClass);
  if (app.callSign || licenseClass || app.licenseExpiresOn) {
    await updateMemberRecord(tx, actor, personId, { callSign: app.callSign, licenseClass, licenseExpiresOn: app.licenseExpiresOn });
  }
  if (type.householdAllowed) await createHousehold(tx, actor, type.id, personId);
  const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
  await createMembershipTerm(tx, actor, { personId, membershipTypeId: type.id, joinDate: today, status: "active" });
  await tx
    .update(application)
    .set({ personId, updatedAt: sql`now()` })
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  await recordAudit(tx, { actor, action: "application.update", targetType: "application", targetId: id, after: { changed: ["personId"], personId } });
  return personId;
}

/**
 * Moves a submitted application, or one waiting for payment, as far as it can go: to waiting for
 * payment while it isn't paid, then to an approver (manual type) or approved (automatic type).
 * Automatic approval that can't go ahead (a call sign on file, a retired type) leaves it for an
 * approver. Returns the status the application ends in.
 */
export async function routeApplication(tx: ClubTransaction, actor: string, id: string): Promise<ApplicationStatus> {
  const clubId = await currentClub(tx);
  const { app, type } = await lockApplication(tx, clubId, id);
  if (app.status !== "submitted" && app.status !== "waiting_for_payment") return app.status;
  const paid = await applicationPaidCents(tx, id);
  if (paid < (app.priceCents ?? 0)) {
    if (app.status === "submitted") await changeApplicationStatus(tx, actor, id, "waiting_for_payment");
    return "waiting_for_payment";
  }
  if (type.approvalMode === "automatic") {
    await tx.execute(sql`savepoint auto_approve`);
    try {
      await approveApplication(tx, "system", id);
      await tx.execute(sql`release savepoint auto_approve`);
      return "approved";
    } catch (error) {
      // A rule the approval checks, or one a concurrent change broke on the way (such as a call sign).
      if (!(error instanceof ApplicationError || error instanceof MembershipError)) throw error;
      await tx.execute(sql`rollback to savepoint auto_approve`);
    }
  }
  await changeApplicationStatus(tx, actor, id, "waiting_for_approval");
  // Each time it comes back to approvers (such as with the applicant's answer), they hear about it again.
  await tx
    .update(application)
    .set({ approversNotifiedAt: null })
    .where(and(eq(application.clubId, clubId), eq(application.id, id)));
  return "waiting_for_approval";
}
