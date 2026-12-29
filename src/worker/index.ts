// pnpm worker: runs background jobs (P0-12). Started from the same image as the web app.
import { waitForMigrations } from "../db/migrate.ts";
import { registerHandler, startJobs, stopJobs } from "../lib/jobs/index.ts";
import { handlers } from "./handlers.ts";
import { scheduleBackups } from "./jobs/backup.ts";
import { scheduleFccImport } from "./jobs/fcc-import.ts";
import { schedulePayPalPayouts } from "./jobs/paypal-payouts.ts";
import { listClubIds } from "../db/operator.ts";
import { scheduleApproverEmails } from "../lib/membership/notify.ts";

// Signal handlers come first, so a stop request during start-up still stops gracefully.
let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`Worker stopping (${signal}).`);
  try {
    await stopJobs();
    process.exit(0);
  } catch (error) {
    console.error("Worker did not stop cleanly:", error);
    process.exit(1);
  }
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));

// The web container applies migrations at start (docs/specs/upgrades.md); wait for it.
await waitForMigrations({ onWait: () => console.log("Waiting for database migrations to finish.") });
await startJobs({ worker: true });
for (const { name, handler, retry } of handlers) {
  await registerHandler(name, handler, retry);
}
// Backups follow the first club's backup.schedule setting as it is when the worker starts.
await scheduleBackups().then(
  (scheduled) => console.log(scheduled ? "Backups scheduled." : "Backups are scheduled once the install has a club."),
  (error: unknown) => console.error("Backups are not scheduled:", error instanceof Error ? error.message : error),
);
// The FCC license import loads the shared fcc_license table once a week for the whole install.
await scheduleFccImport().then(
  (scheduled) => console.log(scheduled ? "FCC license import scheduled." : "The FCC license import is scheduled once the install has a club."),
  (error: unknown) => console.error("The FCC license import is not scheduled:", error instanceof Error ? error.message : error),
);
// PayPal sends no webhook for transfers to the bank; a daily job reads them (does nothing without PayPal keys).
await schedulePayPalPayouts().then(
  (scheduled) => console.log(scheduled ? "PayPal payouts scheduled." : "PayPal payouts are scheduled once the install has a club."),
  (error: unknown) => console.error("PayPal payouts are not scheduled:", error instanceof Error ? error.message : error),
);
// Approvers hear about waiting applications within a couple of minutes (docs/specs/approvals.md).
// Every club is scheduled at start; a worker started before the install looks for the club each minute.
async function scheduleApprovers(): Promise<boolean> {
  const clubIds = await listClubIds();
  for (const clubId of clubIds) await scheduleApproverEmails(clubId);
  return clubIds.length > 0;
}
const reportScheduleError = (error: unknown) => console.error("Approver emails are not scheduled:", error instanceof Error ? error.message : error);
if (await scheduleApprovers().catch((error: unknown) => (reportScheduleError(error), true))) console.log("Approver emails scheduled.");
else {
  console.log("Approver emails are scheduled once the install has a club.");
  const waitForClub = setInterval(() => {
    scheduleApprovers().then((scheduled) => {
      if (!scheduled) return;
      clearInterval(waitForClub);
      console.log("Approver emails scheduled.");
    }, reportScheduleError);
  }, 60_000);
}
console.log(`Worker started with ${handlers.length} job handler(s).`);
