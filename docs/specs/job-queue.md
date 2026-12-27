# Job queue and worker

Requirements: P0-12 (the queue and worker; the status page comes later)
Issue: #12

## The job

Give later features (email, PDFs, imports, syncs, scheduled tasks) one way to run work in the background, scoped to a club, with retries, so a failed job keeps its error and can be retried.

## Who uses it

Contributors and scheduled Claude Code runs writing later features. No screen; the admin status page that uses `listJobs` and `retryJob` is a later issue.

## Acceptance criteria

1. `src/lib/jobs` exports `enqueue(clubId, name, payload)`, `registerHandler(name, handler, retry?)`, `listJobs(clubId, options?)`, `retryJob(clubId, name, jobId)`, `startJobs(options?)` and `stopJobs()`, and nothing that exposes pg-boss. ESLint fails any import of `pg-boss` or `src/db/job-queue.ts` outside `src/lib/jobs/` (and `src/db/` for the latter).
2. `enqueue` stores the job with a payload of `{ clubId, payload }` and returns the job ID. It rejects a club ID that is not a UUID and a name that is not lowercase letters, digits, dots, dashes or underscores.
3. A registered handler is called once per job with `{ id, name, clubId, payload, attempt, tx }`, inside `withClub(clubId)`: `current_setting('app.club_id')` in `tx` equals the job's club ID.
4. `registerHandler`'s retry options (`limit`, `delaySeconds`, `backoff`, `maxDelaySeconds`) are stored on the job's queue and apply to every job of that name. Defaults: 3 retries, 30 seconds, exponential backoff, at most 1 hour between tries.
5. A job whose handler throws is retried as configured; once retries run out it is kept in state `failed` with the last error message. Failed and completed jobs are kept for 30 days.
6. `listJobs(clubId, { state?, limit? })` returns that club's jobs only, newest first, as `{ id, name, state, attempts, createdAt, finishedAt, error }`.
7. `retryJob(clubId, name, jobId)` puts a failed job of that club back in the queue and returns `true`; for a job of another club, or one that is not failed, it returns `false` and changes nothing.
8. `pnpm worker` starts the worker: it waits for pending database migrations (as the placeholder from #11 did), starts the queue with maintenance on, registers the handlers listed in `src/worker/handlers.ts`, prints "Worker started", and on SIGTERM or SIGINT stops gracefully and exits 0.
9. A test runs a job end to end against PostgreSQL: enqueue, the handler runs inside `withClub`, the job is completed.

## Screens and states

None.

## Settings

None. Retry policy is code, set per job name by the feature that registers the handler. The connection is `DATABASE_URL`, as for the app.

## Out of scope

The admin status page (a later P0-12 issue), cron schedules (added with the first scheduled task) and any real job handler. The worker container from #63 now runs `node src/worker/index.ts` in place of its placeholder.

## Assumptions

- pg-boss keeps its tables in its own `pgboss` schema and creates it on first start, as ADR 0015 says. They have no `club_id` column; every query from `src/lib/jobs` filters by the `clubId` in the payload.
- The connection string reaches `src/lib/jobs` through `src/db/job-queue.ts`, not `@/db`, so the database boundary (`@/db` exports `withClub` and the schema only) stays as it is.
- The web app starts pg-boss lazily on the first `enqueue`, `listJobs` or `retryJob` with maintenance and scheduling off; only the worker supervises queues. `startJobs({ worker: true })` throws if the queue already started without maintenance in the same process.
- A queue is created on first use. `enqueue` creates a missing queue with the retry policy passed in its options (added with email, #16), or the default policy; `registerHandler` sets the policy, so jobs sent before the worker first registers a handler use the defaults.
- The worker takes one job at a time per name and polls every 2 seconds. The handler's transaction is open for the whole job, so long jobs (such as sending email) should do slow network calls before writing.
- `src/lib/jobs` and `src/worker` import with relative `.ts` paths so `pnpm worker` runs with Node's built-in TypeScript support, like `pnpm db:migrate`.
- `listJobs` reads at most 100 jobs per queue, newest first, before merging; the status page can page later if a club needs more.
