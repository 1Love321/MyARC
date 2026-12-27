import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as api from "./index.ts";
import { enqueue, listJobs, registerHandler, retryJob, startJobs, stopJobs, type JobSummary } from "./index.ts";

// Queue names are unique to this run, so jobs left by an earlier run never interfere.
const run = randomUUID().slice(0, 8);
const clubA = randomUUID();
const clubB = randomUUID();

async function waitFor(clubId: string, id: string, state: JobSummary["state"]): Promise<JobSummary> {
  for (let i = 0; i < 100; i++) {
    const job = (await listJobs(clubId)).find((j) => j.id === id);
    if (job?.state === state) return job;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Job ${id} did not reach ${state}`);
}

beforeAll(async () => {
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
});

afterAll(async () => {
  await stopJobs();
});

describe("job queue boundary", () => {
  it("exports the queue interface and nothing from pg-boss", () => {
    expect(Object.keys(api).sort()).toEqual(["enqueue", "listJobs", "registerHandler", "retryJob", "startJobs", "stopJobs"]);
  });

  it.each([
    ['import { PgBoss } from "pg-boss";', "src/app/example.ts", 1],
    ['import { jobQueueConnection } from "@/db/job-queue";', "src/app/example.ts", 1],
    ['import { PgBoss } from "pg-boss";', "src/lib/jobs/example.ts", 0],
    ['import { jobQueueConnection } from "../../db/job-queue.ts";', "src/lib/jobs/example.ts", 0],
    ['import pg from "pg";', "src/lib/jobs/example.ts", 1],
  ])("lint on `%s` in %s reports %i error", async (code, filePath, errors) => {
    const [result] = await new ESLint().lintText(code, { filePath });
    expect(result!.messages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(errors);
  });
});

describe("enqueue", () => {
  it("rejects a club ID that is not a UUID and a name with other characters", async () => {
    await expect(enqueue("club-a", `test.${run}.ok`, {})).rejects.toThrow(TypeError);
    await expect(enqueue(clubA, "Bad Name!", {})).rejects.toThrow(TypeError);
  });
});

describe("a job end to end", () => {
  it("runs the handler once inside withClub and completes the job", async () => {
    const name = `test.${run}.echo`;
    const seen: { clubId: string; payload: unknown; setting: string | undefined; attempt: number }[] = [];
    await registerHandler<{ callsign: string }>(name, async ({ clubId, payload, tx, attempt }) => {
      const { rows } = await tx.execute<{ club: string }>(sql`select current_setting('app.club_id', true) as club`);
      seen.push({ clubId, payload, setting: rows[0]?.club, attempt });
    });
    const id = await enqueue(clubA, name, { callsign: "N0CALL" });
    const job = await waitFor(clubA, id, "completed");
    expect(seen).toEqual([{ clubId: clubA, payload: { callsign: "N0CALL" }, setting: clubA, attempt: 1 }]);
    expect(job).toMatchObject({ name, attempts: 1, error: null });
    expect(job.finishedAt).toBeInstanceOf(Date);
  });
});

describe("retries", () => {
  it("retries as configured, then keeps the job as failed with its error, and retryJob runs it again", async () => {
    const name = `test.${run}.flaky`;
    let calls = 0;
    let succeed = false;
    await registerHandler(
      name,
      async () => {
        calls++;
        if (!succeed) throw new Error(`Sample failure ${calls}`);
      },
      { limit: 1, delaySeconds: 1, backoff: false },
    );
    const id = await enqueue(clubA, name, {});
    const failed = await waitFor(clubA, id, "failed");
    expect(calls).toBe(2);
    expect(failed).toMatchObject({ attempts: 2, error: "Sample failure 2" });

    expect(await retryJob(clubB, name, id)).toBe(false);
    expect((await listJobs(clubA)).find((j) => j.id === id)?.state).toBe("failed");

    succeed = true;
    expect(await retryJob(clubA, name, id)).toBe(true);
    await waitFor(clubA, id, "completed");
    expect(await retryJob(clubA, name, id)).toBe(false);
  });
});

describe("listJobs", () => {
  it("returns only the club's jobs, newest first, filtered by state", async () => {
    const name = `test.${run}.idle`;
    const first = await enqueue(clubB, name, { n: 1 });
    const second = await enqueue(clubB, name, { n: 2 });
    const other = await enqueue(clubA, name, { n: 3 });
    const ids = (await listJobs(clubB, { state: "created" })).map((j) => j.id);
    expect(ids.indexOf(second)).toBeLessThan(ids.indexOf(first));
    expect(ids).toContain(first);
    expect(ids).not.toContain(other);
    expect(await listJobs(clubB, { state: "failed", limit: 5 })).not.toContainEqual(expect.objectContaining({ id: first }));
    expect(await listJobs(clubB, { limit: 1 })).toHaveLength(1);
  });
});
