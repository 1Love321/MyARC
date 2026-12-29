import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { club, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { createApplication, createMembershipType, routeApplication, submitApplication } from "@/lib/membership";
import { applicationStatusKey } from "@/lib/membership/notify";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { loadStatus } from "./load";

// Sample data only, in a club of its own: the processors' keys here are made up and never used.
const clubId = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-status-"));
const stripeKeys = { secretKey: "sk_test_sample_N0CALL", webhookSecret: "whsec_sample_N0CALL" };
let n = 0;

async function routed(priceCents: number): Promise<string> {
  return withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Individual ${++n}`,
      priceCents,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    const id = await createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org" });
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
    return id;
  });
}

const load = (id: string) => loadStatus(clubId, id, applicationStatusKey(clubId, id));

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Club" }));
});

afterAll(async () => {
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("how the status page offers payment", () => {
  it("offers nothing to pay with while no processor is connected and the club wrote no instructions", async () => {
    const id = await routed(2400);
    expect(await load(id)).toMatchObject({ status: "waiting_for_payment", dueCents: 2400, paying: true, providers: [], manualInstructions: "" });
  });

  it("offers each connected processor and the club's instructions while payment is due", async () => {
    await setSetting(clubId, "payments.credentials", { stripe: stripeKeys });
    await setSetting(clubId, "payments.manualInstructions", "  Zelle to treasurer@example.org.  ");
    const id = await routed(2400);
    expect(await load(id)).toMatchObject({ paying: true, providers: ["stripe"], manualInstructions: "Zelle to treasurer@example.org." });
    // With the finance module off, the processor isn't offered; the instructions still are.
    await setSetting(clubId, "club.modules", { finance: false });
    expect(await load(id)).toMatchObject({ paying: true, providers: [], manualInstructions: "Zelle to treasurer@example.org." });
    await setSetting(clubId, "club.modules", {});
  });

  it("offers no payment once nothing is due", async () => {
    const id = await routed(0);
    expect(await load(id)).toMatchObject({ status: "waiting_for_approval", paying: false, providers: [], manualInstructions: "" });
  });
});
