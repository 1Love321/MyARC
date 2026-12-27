// Who may retry a failed job on the jobs page (P0-12); every call is scoped to the signed-in person's club.
import { withClub } from "@/db";
import { retryJob } from "@/lib/jobs";
import { can } from "@/lib/permissions";

export { jobStateFilters, jobStateTone, parseJobState } from "./states";

export type RetryResult = "retried" | "not-retried" | "forbidden";

/** Puts a failed job of the club back in the queue, if the person may change club settings. */
export async function retryJobAs(clubId: string, personId: string, name: string, jobId: string): Promise<RetryResult> {
  const allowed = await withClub(clubId, (tx) => can(tx, personId, "admin.settings"));
  if (!allowed) return "forbidden";
  return (await retryJob(clubId, name, jobId)) ? "retried" : "not-retried";
}
