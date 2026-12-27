# Positions screen

Requirements: P0-08
Issue: #22 (part 1: the list; part 2: moving a position)

## The job

Let an officer with permission see who holds each position and move a position to a new person in one step, so the position's access follows the new holder.

## Who uses it

Administrators (move positions) and other officers with `admin.access` (see the list). Members never see it.

## Acceptance criteria

1. `currentHolders(tx)` in `src/lib/positions` returns every position in the club, ordered by name, with the person whose term covers today and that term's start date, or no person and no date when the position is vacant today.
2. `/admin/positions` is a List page in the admin area. Anyone with `admin.access` sees the count ("13 positions, 1 vacant.") and a table of positions with the columns Position, Holder and Holder since; a vacant position says "Vacant". Without `admin.access` the page answers not found. A club with no positions sees an empty state.
3. The officers group in the menu has a "Positions" item for anyone with `admin.access`.
4. With `admin.positions`, each row has a "Move position" link under the position's name (its accessible name names the position) to `/admin/positions/<id>/move`. Without it the links are not shown and the move page answers not found.
5. The move page is a two-step Wizard with a step list (the current step has `aria-current="step"`): step 1 ("Step 1 of 2") asks for the new holder (a select of the club's people, without the current holder) and the date (defaults to today); "Continue" goes to step 2 ("Step 2 of 2: Check your answers"), which lists the position, current holder, new holder and date, each answer with a "Change" link back to step 1 keeping the answers. A missing person, an invalid date or a date before the current term started shows step 1 again with a focused error summary, whose links go to the fields, and a message under each field.
6. "Move position" on step 2 calls `movePosition` with the signed-in person as actor, then returns to the list, which shows a focused success message naming the new holder, the position, the date, and the previous holder with their last day. If the move fails (for example the answers no longer fit), step 1 shows an error that says nothing changed, with the answers kept. If the person lost `admin.positions`, the list says nothing changed (the move page answers not found to them).
7. A Playwright test moves Treasurer (granted the treasurer role) from one sample person to another through the screen; afterwards the new holder sees the treasurer menus (Settings) and can open `/admin`, and the old holder doesn't see them and gets not found. axe with the WCAG 2.2 AA tags passes on every step, and screenshots of each step are saved for phone and desktop in light and dark themes.

## Screens and states

- **List:** count and table; empty ("No positions yet…"); success message after a move; read-only for officers without `admin.positions`.
- **Move, step 1:** form; error summary and field errors; "couldn't move, nothing changed" error.
- **Move, step 2:** check your answers with Change links and the primary "Move position" button.
- **Loading:** pages render on the server with no streamed loading state, as for `/admin`, so not found keeps its status (see the dashboard's `loading.tsx`).

## Settings

None.

## Out of scope

- The officer history page (P0-09, #23).
- Creating, renaming or deleting positions, granting roles to them, and vacating a position without a successor.

## Assumptions

- Seeing the list needs `admin.access`, like the module switches; moving needs `admin.positions`. The treasurer role can therefore see the list read-only.
- "Current holder" is the term that covers today (as `can` counts it), so a move dated in the future shows the new holder from that date. The date field defaults to the database's `current_date`, as `heldPositions` uses.
- Position term dates are calendar dates, so they are shown with `formatDate` in UTC, which keeps the day the officer chose.
- The wizard keeps its answers in the address (`?person=…&date=…&step=check`); nothing is saved until "Move position".
- `movePosition` now returns the new term's ID. The list's success message is found from `?moved=<term ID>`, so it can only describe a move that happened; the previous holder is the latest term of that position that ended on the new term's start date.
- Step 2's "current holder" is the open term's holder, the one whose term the move ends, which can be a holder whose term starts later than today.
- The empty state is not covered by an end-to-end test, since the test club always has positions; it is the DataTable's tested empty state.
- Persons are listed by name with no search; a search comes with the member list.
