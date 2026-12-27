// Every job handler the worker runs. Features add theirs here.
import { createEmailSendHandler, EMAIL_SEND_JOB, EMAIL_SEND_RETRY } from "../lib/email/job.ts";
import type { JobHandler, RetryPolicy } from "../lib/jobs/index.ts";
import { BACKUP_JOB, backupJob } from "./jobs/backup.ts";

export interface HandlerEntry {
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry has its own payload type
  handler: JobHandler<any>;
  retry?: RetryPolicy;
}

export const handlers: HandlerEntry[] = [
  { name: EMAIL_SEND_JOB, handler: createEmailSendHandler(), retry: EMAIL_SEND_RETRY },
  { name: BACKUP_JOB, handler: backupJob, retry: { limit: 2, delaySeconds: 300 } },
];
