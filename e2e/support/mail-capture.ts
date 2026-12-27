// A local SMTP server for the end-to-end tests: keeps every message, sends nothing on.
// GET http://127.0.0.1:3101/messages?to=<address>&port=<smtp port> returns the raw messages for that address
// (and, if given, received on that port). Recipients at refused.example.org are refused, to show a provider error.
import { createServer } from "node:http";
import { SMTPServer } from "smtp-server";

export const MAIL_SMTP_PORT = 2526;
/** A second SMTP port, for the test that saves SMTP settings in the browser. */
export const MAIL_SMTP_PORT_2 = 2527;
export const MAIL_HTTP_PORT = 3101;

const messages: { to: string[]; port: number; raw: string }[] = [];

const smtpOn = (port: number) =>
  new SMTPServer({
    disabledCommands: ["STARTTLS", "AUTH"],
    logger: false,
    onRcptTo(address, _session, callback) {
      if (address.address.endsWith("@refused.example.org")) callback(Object.assign(new Error("5.1.1 Mailbox unavailable"), { responseCode: 550 }));
      else callback();
    },
    onData(stream, session, callback) {
      let raw = "";
      stream.on("data", (chunk: Buffer) => (raw += chunk));
      stream.on("end", () => {
        messages.push({ to: session.envelope.rcptTo.map((r) => r.address), port, raw });
        callback();
      });
    },
  });

const http = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/messages") {
    const to = url.searchParams.get("to");
    const port = Number(url.searchParams.get("port") ?? 0);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(messages.filter((m) => (!to || m.to.includes(to)) && (!port || m.port === port)).map((m) => m.raw)));
    return;
  }
  response.end("ok");
});

if (import.meta.main) {
  smtpOn(MAIL_SMTP_PORT).listen(MAIL_SMTP_PORT, "127.0.0.1");
  smtpOn(MAIL_SMTP_PORT_2).listen(MAIL_SMTP_PORT_2, "127.0.0.1");
  http.listen(MAIL_HTTP_PORT, "127.0.0.1");
}
