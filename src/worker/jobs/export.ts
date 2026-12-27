// The data export job (P0-16, docs/specs/data-export.md). The admin export page queues it; it
// writes the club's zip on the uploads volume, where the web app reads it for the download.
import { EXPORT_JOB, writeExport } from "../../lib/export/index.ts";
import type { JobHandler, RetryPolicy } from "../../lib/jobs/index.ts";

export { EXPORT_JOB };
export const EXPORT_RETRY: RetryPolicy = { limit: 2, delaySeconds: 30 };

export const exportJob: JobHandler<unknown> = async ({ id, clubId, tx }) => {
  await writeExport(tx, clubId, id);
  console.log("Data export written.");
};
