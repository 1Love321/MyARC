import { describe, expect, it } from "vitest";
import { databaseUrl } from "./client.ts";

describe("the unit test run's database", () => {
  // Tests create sample clubs and don't remove them; in the development database they piled up (#219).
  it("is a scratch database of its own, not the development database", () => {
    expect(new URL(databaseUrl()).pathname).toMatch(/^\/myarc_scratch_[0-9a-f]{32}$/);
  });
});
