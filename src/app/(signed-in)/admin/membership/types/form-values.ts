// Reads the type form into a MembershipTypeInput: the price and months are parsed here, so the error
// summary can name them together; every other rule is the library's (checkMembershipType).
import { checkMembershipType, MembershipTypeError, type MembershipTypeInput } from "@/lib/membership/rules";
import { parsePrice } from "./price";

export type Problem = { field: string; code: string };

/** The form's fields as text and switches: what the browser holds while the manager types. */
export type TypeFormValues = {
  name: string;
  price: string;
  renewalModel: string;
  termMonths: string;
  neverExpires: boolean;
  proration: string;
  votes: boolean;
  householdAllowed: boolean;
  eligibilityNotes: string;
  approvalMode: string;
};

/** The input the values stand for, and every problem: parse problems first, then the first rule the library finds broken. */
export function toTypeInput(values: TypeFormValues): { input: MembershipTypeInput; problems: Problem[] } {
  const problems: Problem[] = [];
  const priceCents = parsePrice(values.price);
  if (priceCents === null) problems.push({ field: "priceCents", code: "notMoney" });
  const months = values.termMonths.trim();
  const termMonths = values.neverExpires ? null : /^\d+$/.test(months) ? Number(months) : NaN;
  if (Number.isNaN(termMonths)) problems.push({ field: "termMonths", code: "notWhole" });
  const input = {
    name: values.name,
    priceCents: priceCents ?? 0,
    termMonths: Number.isNaN(termMonths) ? 12 : termMonths,
    renewalModel: values.renewalModel,
    proration: values.proration,
    votes: values.votes,
    eligibilityNotes: values.eligibilityNotes,
    householdAllowed: values.householdAllowed,
    approvalMode: values.approvalMode,
  } as MembershipTypeInput;
  // Check the rest with stand-ins for the fields that didn't parse, so their own message isn't repeated.
  try {
    return { input: checkMembershipType(input), problems };
  } catch (error) {
    if (!(error instanceof MembershipTypeError)) throw error;
    const repeated = problems.some((problem) => problem.field === error.field);
    return { input, problems: repeated ? problems : [...problems, { field: error.field, code: error.code }] };
  }
}

export function readTypeForm(form: FormData): { input: MembershipTypeInput; problems: Problem[] } {
  const text = (name: string) => String(form.get(name) ?? "");
  return toTypeInput({
    name: text("name"),
    price: text("price"),
    renewalModel: text("renewalModel"),
    termMonths: text("termMonths"),
    neverExpires: form.has("neverExpires"),
    proration: text("proration"),
    votes: form.has("votes"),
    householdAllowed: form.has("householdAllowed"),
    eligibilityNotes: text("eligibilityNotes"),
    approvalMode: text("approvalMode"),
  });
}
