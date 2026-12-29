import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { withClub } from "../db/index.ts";
import { club } from "../db/schema/index.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useScratchDatabase } from "../db/scratch-database.ts";

const WORKER = fileURLToPath(new URL("./index.ts", import.meta.url));
const CLUBS = 5_000;

/** Starts the worker, resolves with its output once it prints `until`, and stops it with `signal`. */
async function runWorker( signal: NodeJS.Signals, until: string, timeoutMs: number) {
  const child = spawn(process.execPath, [WORKER], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stderr.on("data", (chunk: Buffer) => (output += chunk));
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Worker did not print "${until}": ${output}`)), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
      if (output.includes(until)) {
        clearTimeout(timer);
        resolve();
      }
    });
  }).catch((error: unknown) => {
    child.kill("SIGKILL");
    throw error;
  });
  const exit = new Promise<number | null>((resolve) => child.on("exit", resolve));
  child.kill(signal);
  return { output, exitCode: await exit };
}

describe("pnpm worker", () => {
  it.each(["SIGTERM", "SIGINT"] as const)("starts, says so, and exits 0 on %s", async (signal) => {
    const { exitCode } = await runWorker(signal, "Worker started", 20_000);
    expect(exitCode).toBe(0);
  }, 30_000);

  describe(`with ${CLUBS} clubs`, () => {
    // The worker inherits this process's environment, so it runs against the scratch database.
    let dropScratch: (() => Promise<void>) | undefined;
    beforeAll(async () => {
      dropScratch = await useScratchDatabase();
      for (let n = 0; n < CLUBS; n += 100) {
        await Promise.all(
          Array.from({ length: 100 }, (_, i) => {
            const id = randomUUID();
            return withClub(id, (tx) => tx.insert(club).values({ id, name: `Sample club ${n + i + 1}` }));
          }),
        );
      }
    }, 60_000);
    afterAll(() => dropScratch?.());

    it("says it started before scheduling the clubs, then schedules approver emails for every club", async () => {
      const { output, exitCode } = await runWorker("SIGTERM", "Approver emails scheduled", 120_000);
      expect(exitCode).toBe(0);
      expect(output.indexOf("Worker started")).toBeGreaterThan(-1);
      expect(output.indexOf("Worker started")).toBeLessThan(output.indexOf("Approver emails scheduled"));
      expect(output).toContain(`Approver emails scheduled for ${CLUBS} clubs.`);
    }, 150_000);
  });
});
