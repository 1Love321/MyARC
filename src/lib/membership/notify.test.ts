import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { application, club, person, position, positionTerm, role, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handlers } from "@/worker/handlers";
import { changeApplicationStatus, createApplication, createMembershipType, routeApplication, submitApplication } from ".";

// The queue is replaced: each test sees the emails it would have sent. Sample data only.
const email = vi.hoisted(() => ({ sent: [] as { to: string | string[]; template: string; values?: Record<string, string> }[], configured: true, failFor: "" }));
vi.mock("@/lib/email", async (original) => {
  const actual = await original<typeof import("@/lib/email")>();
  return {
    ...actual,
    sendEmail: async (_clubId: string, message: (typeof email.sent)[number]) => {
      if (!email.configured) throw new actual.EmailNotConfiguredError("Not set up");
      if (email.failFor && message.values?.applicantName === email.failFor) throw new Error("The queue is down");
      email.sent.push(message);
      return randomUUID();
    },
  };
});

const { applicationStatusKey, applicationStatusUrl, approverEmails, checkApplicationStatusKey, NOTIFY_APPROVERS_JOB, notifyApplicant, notifyApprovers } =
  await import("./notify.ts");

const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const keyDir = mkdtempSync(join(tmpdir(), "myarc-notify-"));
let typeId = "";

async function addPerson(name: string, mail: string | null): Promise<string> {
  const [row] = await inA((tx) => tx.insert(person).values({ clubId: clubA, name, email: mail }).returning({ id: person.id }));
  return row!.id;
}

async function waiting(name = "Pat Sample"): Promise<string> {
  const id = await inA((tx) => createApplication(tx, "applicant", { membershipTypeId: typeId, name, email: "pat@example.org" }));
  await inA((tx) => submitApplication(tx, "applicant", id));
  await inA((tx) => routeApplication(tx, "applicant", id));
  return id;
}

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  await setSetting(clubA, "club.address", "https://club.example.org");
  await inA((tx) => seedDefaultRoles(tx, "system"));
  typeId = await inA((tx) =>
    createMembershipType(tx, "system", {
      name: "Individual",
      priceCents: 0,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );
});

afterAll(() => rmSync(keyDir, { recursive: true, force: true }));

beforeEach(() => {
  email.sent.length = 0;
  email.configured = true;
  email.failFor = "";
});

const roleId = async (tx: ClubTransaction, key: string) => (await tx.select({ id: role.id }).from(role).where(eq(role.key, key)))[0]!.id;

describe("approverEmails", () => {
  it("lists people holding membership.approve directly or through a position they hold today", async () => {
    expect(await inA(approverEmails)).toEqual([]);
    const manager = await addPerson("Sam Manager", "Manager@example.org");
    const secretary = await addPerson("Lee Secretary", "secretary@example.org");
    const former = await addPerson("Kim Former", "former@example.org");
    const noEmail = await addPerson("Ray Nomail", null);
    const treasurer = await addPerson("Ann Treasurer", "treasurer@example.org");
    const [office] = await inA((tx) => tx.insert(position).values({ clubId: clubA, name: "Secretary" }).returning({ id: position.id }));
    await inA(async (tx) => {
      await grantRole(tx, "system", await roleId(tx, "membershipManager"), { person: manager });
      await grantRole(tx, "system", await roleId(tx, "membershipManager"), { person: noEmail });
      await grantRole(tx, "system", await roleId(tx, "treasurer"), { person: treasurer });
      await grantRole(tx, "system", await roleId(tx, "administrator"), { position: office!.id });
      await tx.insert(positionTerm).values([
        { clubId: clubA, positionId: office!.id, personId: former, startDate: "2020-01-01", endDate: "2021-01-01" },
        { clubId: clubA, positionId: office!.id, personId: secretary, startDate: "2021-01-01" },
      ]);
    });
    expect(await inA(approverEmails)).toEqual(["manager@example.org", "secretary@example.org"]);
    expect(await withClub(clubB, approverEmails)).toEqual([]);
  });
});

describe("notifyApprovers", () => {
  it("emails approvers once about each waiting application, linking to the queue", async () => {
    const first = await waiting("Pat Sample");
    const second = await waiting("Chris Sample");
    expect(await notifyApprovers(clubA)).toBe(2);
    // One email per approver, so no approver sees the others' addresses.
    expect(email.sent.map((m) => [m.template, m.to, m.values?.applicantName])).toEqual([
      ["applicationWaiting", "manager@example.org", "Pat Sample"],
      ["applicationWaiting", "secretary@example.org", "Pat Sample"],
      ["applicationWaiting", "manager@example.org", "Chris Sample"],
      ["applicationWaiting", "secretary@example.org", "Chris Sample"],
    ]);
    expect(email.sent[0]!.values).toMatchObject({ clubName: "Sample Radio Club", typeName: "Individual", queueUrl: `https://club.example.org/membership/approvals/${first}` });
    expect(await notifyApprovers(clubA)).toBe(0);
    expect(email.sent).toHaveLength(4);
    const [row] = await inA((tx) => tx.select().from(application).where(eq(application.id, second)));
    expect(row!.approversNotifiedAt).toBeInstanceOf(Date);
  });

  it("announces nothing, and keeps the application for later, while email isn't set up", async () => {
    const id = await waiting();
    email.configured = false;
    expect(await notifyApprovers(clubA)).toBe(0);
    const [row] = await inA((tx) => tx.select().from(application).where(eq(application.id, id)));
    expect(row!.approversNotifiedAt).toBeNull();
    email.configured = true;
    expect(await notifyApprovers(clubA)).toBe(1);
  });

  it("keeps what it announced when queueing fails part-way, and never announces it twice", async () => {
    await waiting("Dana Sample");
    const failing = await waiting("Robin Sample");
    email.failFor = "Robin Sample";
    await expect(notifyApprovers(clubA)).rejects.toThrow("The queue is down");
    expect(email.sent.map((m) => m.values?.applicantName)).toEqual(["Dana Sample", "Dana Sample"]);
    const [row] = await inA((tx) => tx.select().from(application).where(eq(application.id, failing)));
    expect(row!.approversNotifiedAt).toBeNull();
    email.failFor = "";
    expect(await notifyApprovers(clubA)).toBe(1);
    expect(email.sent.map((m) => m.values?.applicantName)).toEqual(["Dana Sample", "Dana Sample", "Robin Sample", "Robin Sample"]);
  });

  it("announces nothing with the membership module off, and goes on once it is on", async () => {
    await waiting();
    await setSetting(clubA, "club.modules", { membership: false });
    expect(await notifyApprovers(clubA)).toBe(0);
    await setSetting(clubA, "club.modules", {});
    expect(await notifyApprovers(clubA)).toBe(1);
  });

  it("waits while no approver has an address, and leaves other clubs' applications alone", async () => {
    const otherType = await withClub(clubB, (tx) =>
      createMembershipType(tx, "system", { name: "Individual", priceCents: 0, termMonths: null, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false }),
    );
    const other = await withClub(clubB, async (tx) => {
      const id = await createApplication(tx, "applicant", { membershipTypeId: otherType, name: "Alex Sample", email: "alex@example.org" });
      await submitApplication(tx, "applicant", id);
      await routeApplication(tx, "applicant", id);
      return id;
    });
    expect(await notifyApprovers(clubB)).toBe(0);
    expect(await notifyApprovers(clubA)).toBe(0);
    const [row] = await withClub(clubB, (tx) => tx.select().from(application).where(eq(application.id, other)));
    expect(row).toMatchObject({ status: "waiting_for_approval", approversNotifiedAt: null });
    expect(email.sent).toEqual([]);
  });

  it("skips applications that aren't waiting for approval", async () => {
    const id = await waiting();
    await inA((tx) => changeApplicationStatus(tx, "system", id, "needs_information", { message: "Which bands?" }));
    expect(await notifyApprovers(clubA)).toBe(0);
  });

  it("is a worker job", () => {
    expect(handlers.map((h) => h.name)).toContain(NOTIFY_APPROVERS_JOB);
  });
});

describe("the status link", () => {
  it("is an HMAC of the club and application that only matches its own application", async () => {
    const id = randomUUID();
    const key = applicationStatusKey(clubA, id);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(checkApplicationStatusKey(clubA, id, key)).toBe(true);
    expect(checkApplicationStatusKey(clubB, id, key)).toBe(false);
    expect(checkApplicationStatusKey(clubA, randomUUID(), key)).toBe(false);
    for (const wrong of [undefined, "", key.slice(1), `${key}x`, ["x"]]) expect(checkApplicationStatusKey(clubA, id, wrong)).toBe(false);
    expect(await applicationStatusUrl(clubA, id)).toBe(`https://club.example.org/join/status/${id}?key=${key}`);
  });
});

describe("notifyApplicant", () => {
  it("emails the applicant the status link with the template for each notice", async () => {
    const id = await waiting();
    const notices = ["needsInformation", "message", "approved", "rejected"] as const;
    for (const notice of notices) expect(await notifyApplicant(clubA, id, notice)).toBe(true);
    expect(email.sent.map((m) => m.template)).toEqual(["applicationNeedsInformation", "applicationMessage", "applicationApproved", "applicationRejected"]);
    expect(email.sent[0]).toMatchObject({ to: "pat@example.org", values: { name: "Pat Sample", clubName: "Sample Radio Club", statusUrl: await applicationStatusUrl(clubA, id) } });
    email.configured = false;
    expect(await notifyApplicant(clubA, id, "message")).toBe(false);
    expect(await notifyApplicant(clubB, id, "message")).toBe(false);
  });
});
