import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import { application, applicationEvent, club, membershipType, withClub } from "./index.ts";

// An application's status history is append-only (docs/specs/applications.md), also for the
// table owner. Sample data only; the rows stay after the run because they can't be deleted.
const clubId = randomUUID();

async function asOwner(query: string): Promise<string> {
  const client = await getPool().connect();
  try {
    await client.query(query);
    return "no error";
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Club" });
    const [type] = await tx
      .insert(membershipType)
      .values({ name: "Individual", priceCents: 0, termMonths: 12, renewalModel: "anniversary", votes: true })
      .returning();
    const [app] = await tx.insert(application).values({ membershipTypeId: type!.id, name: "Pat Sample", email: "pat@example.org" }).returning();
    await tx.insert(applicationEvent).values({ applicationId: app!.id, actor: "applicant", toStatus: "draft" });
  });
  return closeDb;
});

describe("application_event", () => {
  it("rejects UPDATE, DELETE and TRUNCATE, also for the owner", async () => {
    const where = `where club_id = '${clubId}'`;
    expect(await asOwner(`update application_event set message = 'x' ${where}`)).toBe("42501");
    expect(await asOwner(`delete from application_event ${where}`)).toBe("42501");
    expect(await asOwner("truncate application_event cascade")).toBe("42501");
  });
});
