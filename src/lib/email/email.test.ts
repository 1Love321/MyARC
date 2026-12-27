import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import messages from "../../../messages/en-US.json";
import { and, eq } from "drizzle-orm";
import { club, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { enqueue, listJobs, registerHandler, startJobs, stopJobs, type JobSummary } from "@/lib/jobs";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { settingRegistry } from "@/lib/settings/registry";
import {
  createBrevoTransport,
  createSmtpTransport,
  emailTransportFor,
  EmailNotConfiguredError,
  EmailSendError,
  renderEmail,
  sendEmail,
  type EmailMessage,
} from ".";
import { handlers } from "@/worker/handlers";
import { createEmailSendHandler, EMAIL_SEND_RETRY } from "./job";

// Sample data only: example.org addresses, callsign N0CALL. Nothing here leaves this machine.
const PASSWORD = "sample-smtp-password-N0CALL";
const API_KEY = "xkeysib-sample-N0CALL";
const message: EmailMessage = {
  from: { name: "Sample Club", address: "club@example.org" },
  to: ["n0call@example.org"],
  ...renderEmail("test", { clubName: "Sample Club" }),
};

// A local SMTP server: keeps every message it accepts and refuses any recipient at refused.example.org.
const received: { raw: string; user: string | undefined }[] = [];
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS"],
  allowInsecureAuth: true,
  authOptional: true,
  logger: false,
  onAuth(auth, _session, callback) {
    if (auth.username === "n0call" && auth.password === PASSWORD) callback(null, { user: auth.username });
    else callback(new Error("Invalid username or password"));
  },
  onRcptTo(address, _session, callback) {
    if (address.address.endsWith("@refused.example.org")) {
      callback(Object.assign(new Error("5.1.1 Mailbox unavailable"), { responseCode: 550 }));
    } else callback();
  },
  onData(stream, session, callback) {
    let raw = "";
    stream.on("data", (chunk: Buffer) => (raw += chunk));
    stream.on("end", () => {
      received.push({ raw, user: session.user as string | undefined });
      callback();
    });
  },
});

// A local stand-in for Brevo's API.
const brevoRequests: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
const brevo: Server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk: Buffer) => (body += chunk));
  request.on("end", () => {
    brevoRequests.push({ headers: request.headers, body: JSON.parse(body) as Record<string, unknown> });
    response.setHeader("content-type", "application/json");
    if (request.headers["api-key"] !== API_KEY) {
      response.statusCode = 401;
      response.end(JSON.stringify({ code: "unauthorized", message: "Key not found" }));
    } else {
      response.statusCode = 201;
      response.end(JSON.stringify({ messageId: "<sample-1@smtp-relay.example.org>" }));
    }
  });
});

let smtpPort = 0;
let brevoEndpoint = "";
const clubA = randomUUID();
const clubB = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-email-"));
const smtpOptions = () => ({ host: "127.0.0.1", port: smtpPort, secure: false, username: "n0call", password: PASSWORD });

beforeAll(async () => {
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  smtpPort = (smtp.server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => brevo.listen(0, "127.0.0.1", resolve));
  brevoEndpoint = `http://127.0.0.1:${(brevo.address() as AddressInfo).port}/v3/smtp/email`;
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  await startJobs({ worker: true, pollingIntervalSeconds: 0.5 });
});

afterAll(async () => {
  await stopJobs();
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
  await new Promise((resolve) => brevo.close(resolve));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("messages", () => {
  it("take the subject and text from the message file, with an escaped HTML part", () => {
    expect(message.subject).toBe(messages.email.test.subject.replace("{clubName}", "Sample Club"));
    expect(message.text).toBe(messages.email.test.body.replace("{clubName}", "Sample Club"));
    const { html } = renderEmail("test", { clubName: "<b>N0CALL & Friends</b>" });
    expect(html).toContain("<p>This is a test email from MyARC for &lt;b&gt;N0CALL &amp; Friends&lt;/b&gt;.</p>");
    expect(html).toContain('<html lang="en-US">');
    expect(html).not.toContain("<b>");
  });

  it("throw when a value is missing instead of sending the message key", () => {
    expect(() => renderEmail("test")).toThrow();
  });
});

describe("SMTP transport", () => {
  it("sends plain-text and HTML parts, signing in with the username and password", async () => {
    const result = await createSmtpTransport(smtpOptions()).send(message);
    expect(result.providerId).toBeTruthy();
    const { raw, user } = received.at(-1)!;
    expect(user).toBe("n0call");
    expect(raw).toMatch(/^Subject: Test email from Sample Club/m);
    expect(raw).toMatch(/^To: n0call@example\.org/m);
    expect(raw).toContain("Content-Type: text/plain");
    expect(raw).toContain("Content-Type: text/html");
  });

  it("fails with the server's reply and without the password", async () => {
    const error = await createSmtpTransport(smtpOptions())
      .send({ ...message, to: ["n0call@refused.example.org"] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toMatch(/550.*Mailbox unavailable/);
    expect((error as Error).message).not.toContain(PASSWORD);
  });

  it("fails with the server's reply to a wrong password, without the password", async () => {
    const wrong = "wrong-sample-password-N0CALL";
    const error = await createSmtpTransport({ ...smtpOptions(), password: wrong }).send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toMatch(/535/);
    expect((error as Error).message).not.toContain(wrong);
  });
});

describe("Brevo transport", () => {
  it("posts the message with the API key and returns Brevo's message ID", async () => {
    const result = await createBrevoTransport({ apiKey: API_KEY, endpoint: brevoEndpoint }).send(message);
    expect(result.providerId).toBe("<sample-1@smtp-relay.example.org>");
    const { headers, body } = brevoRequests.at(-1)!;
    expect(headers["api-key"]).toBe(API_KEY);
    expect(body).toEqual({
      sender: { name: "Sample Club", email: "club@example.org" },
      to: [{ email: "n0call@example.org" }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html,
    });
  });

  it("fails with Brevo's status and message and without the API key", async () => {
    const error = await createBrevoTransport({ apiKey: "xkeysib-wrong-N0CALL", endpoint: brevoEndpoint })
      .send(message)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toBe("Brevo did not accept the message (HTTP 401): unauthorized: Key not found");
  });
});

describe("settings", () => {
  it("keep the SMTP password and Brevo API key secret", () => {
    expect(settingRegistry["email.smtpPassword"].secret).toBe(true);
    expect(settingRegistry["email.brevoApiKey"].secret).toBe(true);
    expect(settingRegistry["email.transport"].default).toBe("none");
  });

  it("choose the transport", async () => {
    await expect(emailTransportFor(clubA)).rejects.toThrow(EmailNotConfiguredError);
    await setSetting(clubA, "email.transport", "brevo");
    await setSetting(clubA, "email.brevoApiKey", API_KEY);
    await (await emailTransportFor(clubA, { brevoEndpoint })).send(message);
    expect(brevoRequests.at(-1)!.headers["api-key"]).toBe(API_KEY);
    await setSetting(clubA, "email.transport", "smtp");
    await setSetting(clubA, "email.smtp", { host: "127.0.0.1", port: smtpPort, secure: false, username: "n0call" });
    await setSetting(clubA, "email.smtpPassword", PASSWORD);
    const before = received.length;
    await (await emailTransportFor(clubA, { brevoEndpoint })).send(message);
    expect(received).toHaveLength(before + 1);
    const stored = await withClub(clubA, (tx) =>
      tx.select().from(setting).where(and(eq(setting.clubId, clubA), eq(setting.key, "email.smtpPassword"))),
    );
    expect(stored[0]?.isSecret).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);
  });
});

async function waitFor(clubId: string, id: string, state: JobSummary["state"]): Promise<JobSummary> {
  for (let i = 0; i < 150; i++) {
    const job = (await listJobs(clubId)).find((j) => j.id === id);
    if (job?.state === state) return job;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Job ${id} did not reach ${state}`);
}

describe("sendEmail and the email.send job", () => {
  it("is registered in the worker with 5 retries, 60 seconds apart with backoff", () => {
    expect(EMAIL_SEND_RETRY).toEqual({ limit: 5, delaySeconds: 60, backoff: true });
    expect(handlers.find((h) => h.name === "email.send")?.retry).toBe(EMAIL_SEND_RETRY);
  });

  it("queues nothing for a club without a transport or a from address", async () => {
    await expect(sendEmail(clubB, { to: "n0call@example.org", template: "test" })).rejects.toThrow(EmailNotConfiguredError);
    await setSetting(clubB, "email.transport", "smtp");
    await expect(sendEmail(clubB, { to: "n0call@example.org", template: "test" })).rejects.toThrow(EmailNotConfiguredError);
    expect(await listJobs(clubB)).toEqual([]);
  });

  it("queues one email.send job for the club", async () => {
    await setSetting(clubA, "email.from", { name: "Sample Club", address: "club@example.org" });
    const id = await sendEmail(clubA, { to: "n0call@example.org", template: "test", values: { clubName: "Sample Club" } });
    expect((await listJobs(clubA)).filter((j) => j.id === id).map((j) => j.name)).toEqual(["email.send"]);
  });

  // The handler runs under a queue name of its own, so a worker started by another test can't take the job.
  it("delivers through the club's transport, and a refused message fails with the provider's answer", async () => {
    const name = `test.${randomUUID().slice(0, 8)}.email`;
    await registerHandler(name, createEmailSendHandler({ brevoEndpoint }), { limit: 1, delaySeconds: 1, backoff: false });
    const payload = { to: message.to, subject: message.subject, text: message.text, html: message.html };
    const before = received.length;
    const sent = await enqueue(clubA, name, payload);
    await waitFor(clubA, sent, "completed");
    expect(received).toHaveLength(before + 1);
    expect(received.at(-1)!.raw).toMatch(/^From: "?Sample Club"? <club@example\.org>/m);

    const refused = await enqueue(clubA, name, { ...payload, to: ["n0call@refused.example.org"] });
    const failed = await waitFor(clubA, refused, "failed");
    expect(failed.attempts).toBe(2);
    expect(failed.error).toMatch(/^The SMTP server did not accept the message: 550.*Mailbox unavailable/);
  }, 40_000);
});
