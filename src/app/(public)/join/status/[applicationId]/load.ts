import { withClub } from "@/db";
import { applicationHistory, applicationPaidCents, getApplication } from "@/lib/membership";
import { checkApplicationStatusKey } from "@/lib/membership/notify";

/**
 * The application the status link names, with its messages, or null when the key doesn't match,
 * the application isn't the club's, or it is still a draft. Only what the applicant gave and the
 * messages are returned: nothing about approvers.
 */
export async function loadStatus(clubId: string, id: string, key: unknown) {
  if (!checkApplicationStatusKey(clubId, id, key)) return null;
  return withClub(clubId, async (tx) => {
    const found = await getApplication(tx, id);
    if (!found || found.status === "draft") return null;
    const messages = (await applicationHistory(tx, id))
      .filter((event) => event.message !== "")
      .map((event) => ({ id: event.id, message: event.message, fromApplicant: event.fromApplicant, at: event.createdAt }));
    // What is still owed: the amount due less what has been paid.
    const dueCents = Math.max((found.priceCents ?? 0) - (await applicationPaidCents(tx, id)), 0);
    return { name: found.name, status: found.status, dueCents, messages };
  });
}
