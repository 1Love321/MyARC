// Every job handler the worker runs. Features add theirs here:
// `{ name: "email.send", handler: sendEmail, retry: { limit: 5 } }`.
import type { JobHandler, RetryPolicy } from "../lib/jobs/index.ts";

export interface HandlerEntry {
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry has its own payload type
  handler: JobHandler<any>;
  retry?: RetryPolicy;
}

export const handlers: HandlerEntry[] = [];
