// The background worker: the same image as the web app, started with `node src/worker.ts`
// (ADR 0004). It waits until the web container has applied the database migrations
// (docs/specs/upgrades.md). Issue #12 adds the pg-boss job queue; until then it only waits
// to be stopped.
import { waitForMigrations } from "./db/migrate.ts";

await waitForMigrations({ onWait: () => console.log("Waiting for database migrations to finish.") });

const keepAlive = setInterval(() => undefined, 60_000);

function stop(signal: string): void {
  console.log(`Worker stopping (${signal}).`);
  clearInterval(keepAlive);
}

process.once("SIGTERM", stop);
process.once("SIGINT", stop);
console.log("Worker started. No jobs to run yet.");
