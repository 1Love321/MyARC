import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { club, person, role, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { hasMessage } from "@/i18n/keys";
import { enqueue, listJobs, registerHandler, startJobs, stopJobs } from "@/lib/jobs";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import messages from "../../../../../messages/en-US.json";
import { jobStateFilters, jobStateTone, parseJobState, retryJobAs } from "./jobs";

const clubA = randomUUID();
const clubB = randomUUID();
// Sample people in club A: an administrator and a treasurer (admin.access without admin.settings).
const admin = randomUUID();
const treasurer = randomUUID();
// An administrator of club B, who may retry club B's jobs but not club A's.
const adminB = randomUUID();
const name = `test.${randomUUID().slice(0, 8)}.status`;

async function waitForState(clubId: string, id: string, state: string) {
  for (let i = 0; i < 100; i++) {
    if ((await listJobs(clubId)).find((j) => j.id === id)?.state === state) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Job ${id} did not reach ${state}`);
}

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.insert(club).values({ id, name: "Sample Club" });
      await seedDefaultRoles(tx, "system");
    });
  }
  await withClub(clubA, async (tx) => {
    await tx.insert(person).values([
      { id: admin, clubId: clubA, name: "Alice N0CALL" },
      { id: treasurer, clubId: clubA, name: "Bob N0CALL" },
    ]);
    const roles = await tx.select({ id: role.id, key: role.key }).from(role).where(eq(role.clubId, clubA));
    const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
    await grantRole(tx, "system", roleId("administrator"), { person: admin });
    await grantRole(tx, "system", roleId("treasurer"), { person: treasurer });
  });
  await withClub(clubB, async (tx) => {
    await tx.insert(person).values({ id: adminB, clubId: clubB, name: "Carol N0CALL" });
    const [administrator] = await tx.select({ id: role.id }).from(role).where(eq(role.key, "administrator"));
    await grantRole(tx, "system", administrator!.id, { person: adminB });
  });
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
});

afterAll(async () => {
  await stopJobs();
});

describe("state filter", () => {
  it("offers every state and names each one", () => {
    expect(jobStateFilters).toEqual(["created", "retry", "active", "completed", "failed", "cancelled"]);
    for (const state of jobStateFilters) expect(hasMessage(messages, `jobs.states.${state}`), state).toBe(true);
  });

  it("reads a known state from the address and ignores anything else", () => {
    expect(parseJobState("failed")).toBe("failed");
    expect(parseJobState("FAILED")).toBeUndefined();
    expect(parseJobState("")).toBeUndefined();
    expect(parseJobState(undefined)).toBeUndefined();
    expect(parseJobState(["failed"])).toBeUndefined();
  });

  it("gives each state a tone, so the badge shows an icon with the word", () => {
    expect(jobStateFilters.map(jobStateTone)).toEqual(["info", "warning", "info", "success", "danger", "info"]);
  });
});

describe("retryJobAs", () => {
  it("retries a failed job of the club for someone with admin.settings, and refuses everyone else", async () => {
    let succeed = false;
    await registerHandler(
      name,
      async () => {
        if (!succeed) throw new Error("Sample failure");
      },
      { limit: 0 },
    );
    const id = await enqueue(clubA, name, {});
    await waitForState(clubA, id, "failed");

    expect(await retryJobAs(clubA, treasurer, name, id)).toBe("forbidden");
    expect(await retryJobAs(clubB, admin, name, id)).toBe("forbidden");
    expect(await retryJobAs(clubB, adminB, name, id)).toBe("not-retried");
    expect(await retryJobAs(clubA, admin, name, randomUUID())).toBe("not-retried");
    expect((await listJobs(clubA)).find((j) => j.id === id)?.state).toBe("failed");

    succeed = true;
    expect(await retryJobAs(clubA, admin, name, id)).toBe("retried");
    await waitForState(clubA, id, "completed");
    expect(await retryJobAs(clubA, admin, name, id)).toBe("not-retried");
  });
});
