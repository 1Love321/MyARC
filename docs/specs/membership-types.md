# Membership types and term rules

Requirements: P1-01
Issue: #120

## The job

Store the membership types a club offers and work out, for any join date, when a term starts, when it expires and what it costs, so applications, renewals and the admin screen all use one set of rules.

## Who uses it

Contributors writing later features: the admin screen (#121) creates, edits and retires types and previews a term; members, terms and households (#122) and applications (#126) point at a type. Through them, the membership manager and applicants. No screen in this issue.

## Acceptance criteria

1. A `membership_type` table exists with `club_id` and the club policy, and columns `name` (unique per club), `price_cents` (integer, zero or more), `term_months` (1 to 120, or null for a term that never expires), `renewal_model` (`calendar_year`, `fiscal_year` or `anniversary`), `proration` (`none` or `monthly`), `votes` (boolean), `eligibility_notes` (text, empty by default), `household_allowed` (boolean), `retired_at` (null while the type is offered), `created_at` and `updated_at`. The database rejects a negative price, an unknown renewal model or proration rule, a calendar or fiscal year term that is not a whole number of years, and monthly proration on an anniversary type. #128 adds `approval_mode` (`manual` or `automatic`, docs/specs/approvals.md).
2. `termFor(rules, joinDate, fiscalYearStart)` is a pure function that returns `{ start, end, priceCents }` for a join date (`YYYY-MM-DD`). `end` is the expiry date: the last day the term covers.
   - **Calendar year:** the term starts on 1 January of the join year and ends on 31 December, `term_months / 12` years later.
   - **Fiscal year:** as calendar year, with the year starting on the first day of month `fiscalYearStart` (1 to 12). A July fiscal year: joining on 2027-03-10 gives 2026-07-01 to 2027-06-30; joining on 2027-07-01 gives 2027-07-01 to 2028-06-30.
   - **Anniversary:** the term starts on the join date. The next term starts on the same day of the month `term_months` later, or on the first of the following month when that day doesn't exist; the term ends the day before. Joining on 2028-02-29 for 12 months ends on 2029-02-28; joining on 2027-01-31 for 1 month ends on 2027-02-28.
   - **Never expires** (`term_months` null): the term starts on the join date, `end` is null and the price is the full price.
   - **Proration:** with `none`, the price is the full price. With `monthly` (calendar and fiscal year only), the price is the full price times the months left in the term, counting the join month as a whole month, divided by the term's months, rounded to the nearest cent (half up). Joining a $24.00 calendar-year type on 2027-10-15 costs $6.00; joining on 2027-01-31 costs $24.00.
   - Unit tests cover leap years (2028-02-29 joins, February ends), year boundaries (joins on 31 December and 1 January) and a fiscal year starting in July.
3. `clubDate(instant, timeZone)` returns the calendar date at an instant in a time zone, and `termForClub(tx, clubId, rules, instant?)` returns the term for the club's date at `instant` (now by default), reading `club.fiscalYearStart` and `club.timeZone` from settings. At 2027-01-01T05:00Z a club in America/Phoenix still joins on 2026-12-31.
4. `createMembershipType(tx, actor, input)`, `updateMembershipType(tx, actor, id, changes)` and `retireMembershipType(tx, actor, id)` validate their input, change the row in the caller's `withClub` transaction and write `membershipType.create`, `membershipType.update` and `membershipType.retire` audit entries (target type `membership_type`) with the values before and after. Invalid input throws `MembershipTypeError` naming the field, and nothing is written. A retired type can't be changed or retired again.
5. `listMembershipTypes(tx, { includeRetired })` returns the club's types by name, offered types only unless `includeRetired` is set; `getMembershipType(tx, id)` returns one type or null. A free type and a paid type can exist side by side.
6. Cross-club isolation: a type from another club is not listed, returned, changed or retired.
7. `membership_type` is in the full data export (#32), with a plain-word header for each new column.

## Screens and states

None. The admin screen is #121.

## Settings

None new. The term rules read the existing `club.fiscalYearStart` (month, default January) and `club.timeZone` (default UTC).

## Out of scope

- The admin screen (#121), household member limits and prices (#122), and which type an application or term uses (#122, #126).
- Other proration rules, such as a reduced price for joining in the last months of a year that also covers the next year. Add one as another `proration` value when a club needs it.
- Un-retiring a type and deleting types. Retired types stay, so past terms keep pointing at them.
- Renewal timing (P1-11): renewing early or late calls `termFor` with the renewal date in this issue's form; when a renewal starts the day after the previous term ends is decided with renewals.

## Assumptions

- Like positions, every function takes the caller's `withClub` transaction and an actor, so a change and its audit entry commit together.
- `end` is inclusive (the glossary's expiry date), unlike `position_term.end_date`, because cards and reminders show the last day a member is covered.
- Calendar and fiscal year terms run in whole years from the start of the year containing the join date. A 24-month calendar-year type joined in 2027 runs from 2027-01-01 to 2028-12-31.
- Anniversary types are never prorated: the member pays the full price for a full term from the join date.
- "Months left" counts the join month, so joining on the last day of a month pays for that month. Rounding half up keeps whole-cent prices; a club that wants round prices sets them so.
- A type that never expires (life, honorary) has `term_months` null and ignores its renewal model and proration.
- Changing a type's price or rules affects new terms only; terms (#122) will store what they were charged.
- `MembershipTypeError` carries a `field` (such as `priceCents`) and a `code` (such as `negative`), so the admin screen (#121) can tie the message from `messages/en-US.json` to the field. Its own message is English and for logs only.
- A name is trimmed, 1 to 100 characters, and unique per club; a name taken by a concurrent writer also throws `name:taken`. In `updateMembershipType`, a field given as `undefined` keeps its stored value; eligibility notes are up to 2,000 characters. The price is at most 10,000,000 cents.
