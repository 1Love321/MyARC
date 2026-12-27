import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WORKER = fileURLToPath(new URL("./index.ts", import.meta.url));

describe("pnpm worker", () => {
  it.each(["SIGTERM", "SIGINT"] as const)("starts, says so, and exits 0 on %s", async (signal) => {
    const child = spawn(process.execPath, [WORKER], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stderr.on("data", (chunk: Buffer) => (output += chunk));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Worker did not start: ${output}`)), 20_000);
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk;
        if (output.includes("Worker started")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const exit = new Promise<number | null>((resolve) => child.on("exit", resolve));
    child.kill(signal);
    expect(await exit).toBe(0);
  }, 30_000);
});
