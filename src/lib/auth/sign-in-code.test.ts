import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, person, setting, user, verification, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { authHandler, createUserForPerson, signedInPerson, withAuth } from ".";

const clubId = randomUUID();
const address = "https://members.example.org";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-sign-in-code-"));
const mail: { to: string; raw: string }[] = [];

const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS", "AUTH"],
  logger: false,
  onData(stream, session, callback) {
    let raw = "";
    stream.on("data", (chunk: Buffer) => (raw += chunk));
    stream.on("end", () => {
      mail.push({ to: session.envelope.rcptTo.map((r) => r.address).join(","), raw });
      callback();
    });
  },
});

async function addMember(): Promise<string> {
  const email = `n0call-${randomUUID()}@example.org`;
  const [row] = await withClub(clubId, (tx) => tx.insert(person).values({ clubId, name: "Sample Member", email }).returning());
  await createUserForPerson(clubId, row!.id);
  return email;
}

// Each test has its own client address, so Better Auth's per-address rate limits don't cross tests.
let ipCounter = 10;
function client() {
  ipCounter += 1;
  return `192.0.2.${ipCounter}`;
}

function post(path: string, body: object, ip: string, origin = address) {
  return authHandler(
    clubId,
    new Request(`${address}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}

const sendCode = (email: string, ip: string, origin?: string) =>
  post("/email-otp/send-verification-otp", { email, type: "sign-in" }, ip, origin);
const signIn = (email: string, otp: string, ip: string) => post("/sign-in/email-otp", { email, otp }, ip);

function codeFor(email: string): string {
  const message = mail.findLast((m) => m.to === email);
  const code = /code: (\d{6})/.exec(message?.raw ?? "")?.[1];
  if (!code) throw new Error(`No code was emailed to ${email}`);
  return code;
}

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_URL", "https://env-url.example.net");
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "https://env-origin.example.net");
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  vi.stubEnv("MYARC_KEY_PATH", keyPath);
  await migrate();
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  const { port } = smtp.server.address() as AddressInfo;
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await setSetting(clubId, "club.address", address);
  await setSetting(clubId, "email.transport", "smtp");
  await setSetting(clubId, "email.smtp", { host: "127.0.0.1", port, secure: false, username: "" });
  await setSetting(clubId, "email.from", { name: "Sample Radio Club", address: "club@example.org" });
});

afterAll(async () => {
  // The club stays: its settings wrote audit entries, which are append-only.
  await withClub(clubId, async (tx) => {
    await tx.delete(person).where(eq(person.clubId, clubId));
    await tx.delete(user).where(eq(user.clubId, clubId));
    await tx.delete(verification).where(eq(verification.clubId, clubId));
    await tx.delete(setting).where(eq(setting.clubId, clubId));
  });
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
  rmSync(keyDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("Better Auth's address", () => {
  it("is the club.address setting, never BETTER_AUTH_URL or BETTER_AUTH_TRUSTED_ORIGINS", async () => {
    const context = await withAuth(clubId, (auth) => auth.$context);
    expect(context.baseURL).toBe(`${address}/api/auth`);
    expect(context.options.trustedOrigins).toEqual([address]);
    const origins = await withAuth(clubId, async (auth) => {
      const ctx = await auth.$context;
      return ctx.trustedOrigins;
    });
    expect(origins).toContain(address);
    expect(origins.join()).not.toContain("env-");
  });

  it("refuses a request from another origin, including the one in BETTER_AUTH_TRUSTED_ORIGINS", async () => {
    const email = await addMember();
    for (const origin of ["https://env-origin.example.net", "https://elsewhere.example.net"]) {
      const response = await sendCode(email, client(), origin);
      expect(response.status).toBe(403);
    }
    expect(mail.some((m) => m.to === email)).toBe(false);
  });

  it("follows a changed club.address at once", async () => {
    await setSetting(clubId, "club.address", "https://new.example.org");
    try {
      const context = await withAuth(clubId, (auth) => auth.$context);
      expect(context.baseURL).toBe("https://new.example.org/api/auth");
    } finally {
      await setSetting(clubId, "club.address", address);
    }
  });
});

describe("signing in with an emailed code", () => {
  it("emails a 6-digit code through the club's transport and signs in with it", async () => {
    const email = await addMember();
    const ip = client();
    const sent = await sendCode(email, ip);
    expect(sent.status).toBe(200);
    const message = mail.findLast((m) => m.to === email)!;
    expect(message.raw).toMatch(/Subject: Your sign-in code: \d{6}/);
    expect(message.raw).toContain("From: Sample Radio Club <club@example.org>");

    const response = await signIn(email, codeFor(email), ip);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/better-auth\.session_token=/);
    const body = (await response.json()) as { user: { email: string } };
    expect(body.user.email).toBe(email);
  });

  it("finds the signed-in person from the session cookie, and no one without it", async () => {
    const email = await addMember();
    const ip = client();
    await sendCode(email, ip);
    const response = await signIn(email, codeFor(email), ip);
    const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
    const found = await signedInPerson(clubId, new Headers({ cookie }));
    expect(found).toMatchObject({ name: "Sample Member", email });
    expect(await signedInPerson(clubId, new Headers())).toBeNull();
  });

  it("stores the code hashed and lets it work for 10 minutes", async () => {
    const email = await addMember();
    const before = Date.now();
    await sendCode(email, client());
    const [row] = await withClub(clubId, (tx) =>
      tx.select().from(verification).where(eq(verification.identifier, `sign-in-otp-${email}`)),
    );
    expect(row!.value).not.toContain(codeFor(email));
    const minutes = (row!.expiresAt.getTime() - before) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThan(10.1);
  });

  it("replaces the old code when a new one is asked for", async () => {
    const email = await addMember();
    const ip = client();
    await sendCode(email, ip);
    const first = codeFor(email);
    await sendCode(email, client());
    const second = codeFor(email);
    if (first !== second) expect((await signIn(email, first, ip)).status).toBe(400);
    expect((await signIn(email, second, client())).status).toBe(200);
  });

  it("answers a wrong code with INVALID_OTP and stops the code after 3 wrong tries", async () => {
    const email = await addMember();
    await sendCode(email, client());
    const code = codeFor(email);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) {
      const response = await signIn(email, wrong, client());
      expect(response.status).toBe(400);
      expect(((await response.json()) as { code: string }).code).toBe("INVALID_OTP");
    }
    const response = await signIn(email, code, client());
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code: string }).code).toBe("TOO_MANY_ATTEMPTS");
  });

  it("answers an expired code with OTP_EXPIRED", async () => {
    const email = await addMember();
    await sendCode(email, client());
    await withClub(clubId, (tx) =>
      tx
        .update(verification)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(verification.identifier, `sign-in-otp-${email}`)),
    );
    const response = await signIn(email, codeFor(email), client());
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe("OTP_EXPIRED");
  });

  it("rate-limits code emails to 3 a minute per client address", async () => {
    const email = await addMember();
    const ip = client();
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await sendCode(email, ip)).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("limits code emails to 5 every 15 minutes per address, from any client, and keeps the last code working", async () => {
    const email = await addMember();
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await sendCode(email, client())).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(mail.filter((m) => m.to === email)).toHaveLength(5);
    expect((await signIn(email, codeFor(email), client())).status).toBe(200);
  });

  it("rate-limits sign-in tries to 3 every 10 seconds per client address", async () => {
    const email = await addMember();
    await sendCode(email, client());
    const ip = client();
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await signIn(email, "999999", ip)).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it("sends nothing to an address without a sign-in identity, answers the same and creates no user", async () => {
    const email = `n0call-stranger-${randomUUID()}@example.org`;
    const response = await sendCode(email, client());
    expect(response.status).toBe(200);
    expect(mail.some((m) => m.to === email)).toBe(false);
    expect((await signIn(email, "123456", client())).status).toBe(400);
    const users = await withClub(clubId, (tx) => tx.select().from(user).where(eq(user.email, email)));
    expect(users).toHaveLength(0);
  });
});
