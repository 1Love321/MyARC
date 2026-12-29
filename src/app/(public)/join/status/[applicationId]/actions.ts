"use server";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { application, withClub } from "@/db";
import { ApplicationError, routeApplication, submitApplication, type ApplicationStatus } from "@/lib/membership";
import { checkApplicationStatusKey, notifyApplicant } from "@/lib/membership/notify";
import { installedClubId } from "@/lib/install";

/** Refusals the page explains; anything else says nothing was sent. */
const EXPLAINED = ["message.required", "message.tooLong", "status.notAllowed", "answers.invalid"];

/**
 * The applicant's answer to a request for information: sends the application to the club again
 * with the message, then routes it, as one change. The status key is checked first.
 */
export async function answerApplication(form: FormData): Promise<void> {
  const clubId = await installedClubId();
  const id = String(form.get("applicationId") ?? "");
  const key = String(form.get("key") ?? "");
  const message = String(form.get("message") ?? "");
  if (!clubId || !checkApplicationStatusKey(clubId, id, key)) redirect("/sign-in");
  const page = `/join/status/${encodeURIComponent(id)}`;
  let error = "";
  let routed: ApplicationStatus | undefined;
  try {
    if (!message.trim()) throw new ApplicationError("message", "required", "An answer is required");
    routed = await withClub(clubId, async (tx) => {
      // Only an answer to the club's question: not a draft, nor an application already back with the club.
      const [found] = await tx.select({ status: application.status }).from(application).where(and(eq(application.clubId, clubId), eq(application.id, id))).for("update");
      if (found?.status !== "needs_information") throw new ApplicationError("status", "notAllowed", "The club isn't waiting for an answer");
      await submitApplication(tx, "applicant", id, { message, fromApplicant: true });
      return routeApplication(tx, "applicant", id);
    });
  } catch (caught) {
    const code = caught instanceof ApplicationError ? `${caught.field}.${caught.code}` : "";
    error = EXPLAINED.includes(code) ? code : "failed";
  }
  // An automatic type may approve the answered application at once; the applicant hears as from the queue.
  if (routed === "approved") await notifyApplicant(clubId, id, "approved").catch(() => false);
  // at makes each try's address new, so the form is drawn afresh.
  const at = String(Date.now());
  redirect(`${page}?${new URLSearchParams(error ? { key, error, at } : { key, sent: "1", at })}`);
}
