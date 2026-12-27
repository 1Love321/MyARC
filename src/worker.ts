// The background worker: the same image as the web app, started with `node src/worker.ts`
// (ADR 0004). Issue #12 adds the pg-boss job queue; until then it only waits to be stopped.
const keepAlive = setInterval(() => undefined, 60_000);

function stop(signal: string): void {
  console.log(`Worker stopping (${signal}).`);
  clearInterval(keepAlive);
}

process.once("SIGTERM", stop);
process.once("SIGINT", stop);
console.log("Worker started. No jobs to run yet.");
