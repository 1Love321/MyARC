// The jobs page's states (P0-12): which ones the filter offers and how each one shows. Safe for the browser.
import type { JobSummary } from "@/lib/jobs";
import type { StatusTone } from "@/ui";

type JobState = JobSummary["state"];

/** Every state, in the order a job moves through them; messages name each under jobs.states. */
export const jobStateFilters = ["created", "retry", "active", "completed", "failed", "cancelled"] as const satisfies readonly JobState[];

/** The state in the address, or undefined for anything that isn't one. */
export function parseJobState(value: string | string[] | undefined): JobState | undefined {
  return jobStateFilters.find((state) => state === value);
}

const tones: Record<JobState, StatusTone> = {
  created: "info",
  retry: "warning",
  active: "info",
  completed: "success",
  failed: "danger",
  cancelled: "info",
};

export function jobStateTone(state: JobState): StatusTone {
  return tones[state];
}
