// A local SMTP server for the end-to-end tests: keeps every message, sends nothing on.
// GET http://127.0.0.1:3101/messages?to=<address> returns the raw messages for that address.
import { createServer } from "node:http";
import { SMTPServer } from "smtp-server";

export const MAIL_SMTP_PORT = 2526;
export const MAIL_HTTP_PORT = 3101;

const messages: { to: string[]; raw: string }[] = [];

const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS", "AUTH"],
  logger: false,
  onData(stream, session, callback) {
    let raw = "";
    stream.on("data", (chunk: Buffer) => (raw += chunk));
    stream.on("end", () => {
      messages.push({ to: session.envelope.rcptTo.map((r) => r.address), raw });
      callback();
    });
  },
});

const http = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/messages") {
    const to = url.searchParams.get("to");
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(messages.filter((m) => !to || m.to.includes(to)).map((m) => m.raw)));
    return;
  }
  response.end("ok");
});

if (import.meta.main) {
  smtp.listen(MAIL_SMTP_PORT, "127.0.0.1");
  http.listen(MAIL_HTTP_PORT, "127.0.0.1");
}
