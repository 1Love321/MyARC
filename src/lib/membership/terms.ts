// Term rules (P1-01, docs/specs/membership-types.md). termFor and clubDate are pure and live in
// rules.ts; termForClub reads the club's fiscal year start and time zone from settings inside the
// caller's withClub transaction.
import type { ClubTransaction } from "../../db/index.ts";
import { readSetting } from "../settings/index.ts";
import { clubDate, termFor, type Term, type TermRules } from "./rules.ts";

export { clubDate, termFor, type Proration, type RenewalModel, type Term, type TermRules } from "./rules.ts";

/** The term for joining at instant (now by default), on the club's date, with the club's fiscal year start. */
export async function termForClub(tx: ClubTransaction, clubId: string, rules: TermRules, instant: Date = new Date()): Promise<Term> {
  const timeZone = await readSetting(tx, clubId, "club.timeZone");
  const fiscalYearStart = await readSetting(tx, clubId, "club.fiscalYearStart");
  return termFor(rules, clubDate(instant, timeZone), fiscalYearStart);
}
