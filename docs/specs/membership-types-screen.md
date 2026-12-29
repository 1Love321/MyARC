# Membership types screen

Requirements: P1-01
Issue: #121 (part 1: the list; part 2: the shared rules; part 3: adding and editing; part 4: retiring)

## The job

Let the membership manager see, add, edit and retire the club's membership types, and see what a type would charge someone joining today, so the club's offer is set up without a developer.

## Who uses it

The membership manager and administrators (anyone with `membership.manage`). Members and other officers never see it.

## Acceptance criteria

1. `/admin/membership/types` is a List page in the admin area. With `membership.manage` it shows the count ("3 membership types, 1 retired.") and a table with the columns Membership type, Price and Term, ordered by name, retired types included. Price is formatted money ("Free" for zero); Term says "Calendar year", "Fiscal year", "12 months from joining" and so on, or "Never expires". A retired type shows a "Retired" badge (an icon and a word) under its name. Without `membership.manage` (or with the membership module off) the page answers not found. A club with no types sees an empty state.
2. The officers group in the menu has a "Membership types" item for anyone with `membership.manage`.
3. The list has one primary action, an "Add membership type" link to `/admin/membership/types/new`. Each offered type has an "Edit" link under its name (its accessible name names the type) to `/admin/membership/types/<id>`; a retired type has none, and its edit page answers not found (tested in part 2, with the edit page).
4. The add and edit pages are one Form page with the fields Name, Price, Renewal model (Calendar year, Fiscal year, Anniversary), Term length in months, Never expires, Proration (None, Monthly), Votes, Household members allowed and Eligibility notes, filled with the type's values on the edit page. Saving calls `createMembershipType` or `updateMembershipType` with the signed-in person as actor, then returns to the list with `?saved=<id>&change=added` (or `updated`), which shows a focused success message naming the type ("Family added.", "Family saved."); the message is dropped from the address so a reload doesn't repeat it.
5. The form shows a preview of the term and price for someone joining today, on the club's date (`club.timeZone`) with the club's fiscal year start, computed with `termFor` as the fields change. For example, a $24.00 calendar-year type with monthly proration joined on 2027-04-10 previews "Jan 1, 2027 to Dec 31, 2027, $18.00." under "Someone joining today"; a type that never expires previews "From Apr 10, 2027, never expires, $0.00." With values the type rules reject (the same checks `createMembershipType` makes, shared rather than written twice) it says what to fix instead of a preview. The end-to-end test computes the expected text with `termFor` and `clubDate`, so it doesn't depend on the day it runs.
6. Invalid input (a price that isn't money, a term that isn't a whole number, or a `MembershipTypeError`) shows the form again with the values kept, a focused error summary whose links go to the fields, and a message under each field it names, tied to the field with `aria-describedby` and `aria-invalid`. Nothing is saved.
7. The edit page has a separate, secondary "Retire membership type" button that opens a confirm dialog naming the type; confirming calls `retireMembershipType` and returns to the list with a focused message that the type is retired and stays on existing terms. Retired types stay in the list as "Retired" and are not offered for new terms (`listMembershipTypes` leaves them out).
8. If the person lost `membership.manage`, saving or retiring changes nothing and says so.
9. Playwright tests add a type, edit it, see the preview and a validation error (and that nothing was saved), retire it, and are refused after losing `membership.manage` (AC 8), all through the screen. axe with the WCAG 2.2 AA tags passes on the list and the form, and screenshots are saved for phone and desktop in light and dark themes.

## Screens and states

- **List:** count and table; empty ("No membership types yet…"); success message after a change.
- **Add / edit:** form with the preview; error summary and field errors; "couldn't save, nothing changed" error; retire dialog on the edit page.
- **Loading:** pages render on the server with no streamed loading state, as for `/admin`, so not found keeps its status.

## Settings

None new. The preview reads `club.timeZone` and `club.fiscalYearStart`.

## Out of scope

- Household member limits and prices per type (P1-02, #122) and approval mode (P1-04).
- Un-retiring and deleting types (see docs/specs/membership-types.md).
- No new table: the screen uses `membership_type` from #120, which is already in the full data export.

## Assumptions

- The type form is one Form page rather than a Wizard: it is an officer settings form of nine short fields, like email settings, with a preview instead of a check-your-answers step.
- The list shows retired types (with a Retired badge) so the manager can see what existing terms point at; only offered types get an Edit link. The badge sits under the name, where the Edit link would be, so phones keep three columns as on the positions screen.
- The price is typed in dollars ("25" or "25.00"); a leading "$" and thousands commas are accepted. More than two decimals, a minus sign or any other text is "not money". The text is turned into integer cents by its digits (dollars × 100 + cents), never through floating point.
- The term length is in months, as `term_months` stores it; "Never expires" stores null and hides the months field. Renewal model and proration stay visible and are still checked, as the database still rejects monthly proration on an anniversary type.
- The pure rules (`termFor`, `clubDate` and the type checks `createMembershipType` makes) move to a module with no database imports, so the form's preview and the library share them; the library's behaviour doesn't change.
- Switching the membership module off isn't covered end to end: it would hide the screen from every test running at the same time. `can()` already refuses permissions of a module that is off, with its own unit tests.
- The empty state, the exact count and the full order aren't covered end to end, since the test club's database outlives runs and always has types; the empty state is the DataTable's tested empty state, and the test checks its own types appear in name order.
- The preview has no live region, so it isn't read out on every keystroke; it sits right after the fields it depends on.
- The library reports one rule broken at a time; the form also checks the price and months it parses itself, so the summary can list more than one problem.
- Eligibility notes use the one-line text field, as `src/ui` has no multi-line field yet.
- The menu item sits in the officers group, as the positions screen does, though it belongs to the membership module, so switching that module off hides it.
