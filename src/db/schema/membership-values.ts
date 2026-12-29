// The allowed values of membership_type's rule columns. No imports, so the browser can use them too (the type form's preview).

/** How a membership type's terms line up with the calendar (docs/specs/membership-types.md). */
export const RENEWAL_MODELS = ["calendar_year", "fiscal_year", "anniversary"] as const;
/** How the price of a term joined part-way through a year is worked out. */
export const PRORATION_RULES = ["none", "monthly"] as const;
/** How a type's applications are approved (P1-04, docs/specs/approvals.md). */
export const APPROVAL_MODES = ["manual", "automatic"] as const;
