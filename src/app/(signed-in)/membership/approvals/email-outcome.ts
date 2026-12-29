/** What the page says about the applicant's email: sent, not set up (the club has no email), or failed just now. */
export type EmailOutcome = "yes" | "notSetUp" | "failed";

/** Runs the send and names its outcome; a send that throws is "failed", never "not set up". */
export async function emailOutcome(send: () => Promise<boolean>): Promise<EmailOutcome> {
  try {
    return (await send()) ? "yes" : "notSetUp";
  } catch {
    return "failed";
  }
}
