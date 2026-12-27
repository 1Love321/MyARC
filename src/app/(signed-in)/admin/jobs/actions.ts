"use server";
import { redirect } from "next/navigation";
import { viewer } from "../../viewer";
import { parseJobState, retryJobAs } from "./jobs";

/** Retries a failed job from the jobs page; refused, and nothing changed, without admin.settings. */
export async function retryFailedJob(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result = "error=1";
  try {
    const outcome = await retryJobAs(clubId, person.id, String(form.get("name") ?? ""), String(form.get("job") ?? ""));
    result = outcome === "retried" ? "retried=1" : outcome === "forbidden" ? "error=forbidden" : "error=1";
  } catch (error) {
    console.error("Retrying a job failed:", error);
  }
  // Keep the filter the person was using; only the result flag leaves the address after it shows.
  const state = parseJobState(String(form.get("state") ?? ""));
  redirect(`/admin/jobs?${state ? `state=${state}&` : ""}${result}`);
}
