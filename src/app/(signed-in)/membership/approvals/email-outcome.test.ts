import { describe, expect, it } from "vitest";
import { emailOutcome } from "./email-outcome";

describe("emailOutcome", () => {
  it("tells a sent email, a club without email and a failed send apart", async () => {
    expect(await emailOutcome(async () => true)).toBe("yes");
    expect(await emailOutcome(async () => false)).toBe("notSetUp");
    expect(await emailOutcome(async () => Promise.reject(new Error("The queue is down")))).toBe("failed");
  });
});
