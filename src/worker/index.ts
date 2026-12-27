// pnpm worker: runs background jobs (P0-12). Started from the same image as the web app.
import { waitForMigrations } from "../db/migrate.ts";
import { registerHandler, startJobs, stopJobs } from "../lib/jobs/index.ts";
import { handlers } from "./handlers.ts";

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
console.log(`Worker started with ${handlers.length} job handler(s).`);
