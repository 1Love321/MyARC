# Positions and terms

Requirements: P0-08, P0-09
Issue: #15

## The job

Let a club hand a position such as Treasurer from one person to the next in one step, so the position's roles follow the new holder, while every past term stays on record.

## Who uses it

Contributors writing later features (the positions screen in #22 and elections call these functions), and through them administrators and officers. No screen in this issue.

## Acceptance criteria

1. Two tables exist, each with `club_id` and the club policy: `position` (`name`, unique per club) and `position_term` (`position_id`, `person_id`, `start_date`, optional `end_date`, with `end_date` not before `start_date`). Composite keys on `(club_id, …)` keep a term pointing at a position and person in its own club, and `role_grant.position_id` gets the same composite key to `position`.
2. A position has at most one open term (no `end_date`); the database enforces it. A person can hold several positions at once.
3. `createPosition(tx, actor, name)` creates a position and writes a `position.create` audit entry.
4. `movePosition(tx, actor, positionId, newPersonId, date)` ends the open term on `date` and starts the new person's term on `date`, in the caller's transaction, and writes one `position.move` audit entry with the old and new holder. A vacant position just gets the new term. It throws `PositionError` if the position or person is not in the club, the date is not a valid `YYYY-MM-DD` date, the date is before the open term's start, or the person already holds the position.
5. The positions subject source is registered with `registerSubjectSource`, so `can` counts the positions a person holds today (start date on or before today, end date after today or none). After a Treasurer handover, the old holder fails and the new holder passes every permission the Treasurer role holds.
6. Past terms are never deleted: the database rejects deleting a term and changing anything on it except setting an open term's end date. `positionHistory(tx, positionId?)` returns every term, with position name, person name and dates, ordered by position name then start date.
7. Cross-club isolation: a position or person from another club cannot be moved into (`movePosition` throws), and the database rejects a term or grant pointing into another club.

## Screens and states

None. The officer history page from P0-09's done-when is its own page (#23, docs/specs/officer-history.md); it reads `positionHistory`.

## Settings

None.

## Out of scope

- Screens (#22), vacating a position without a successor, renaming or deleting positions, and positions with more than one holder at a time.
- A position's mailbox or alias (glossary), which comes with email routing.
- Officer flags from the bylaws.

## Assumptions

- Like the roles functions, every function takes the caller's `withClub` transaction and an actor; the issue's `movePosition(positionId, newPersonId, date)` gains `tx` and `actor`. The caller commits, so the end of one term and the start of the next commit together.
- A position has one holder at a time; a board with several seats is several positions.
- Dates are calendar dates (`date` columns, `YYYY-MM-DD` strings). A term covers its start date up to, but not including, its end date, so on a handover day the new holder has the access. "Today" is the database's `current_date`; using the club's time zone can come with a club time-zone setting.
- A term's person and position cannot be deleted while terms point at them (`on delete restrict`), since history is kept. Deleting a position that has a role grant but no terms removes the grant (`on delete cascade`), as for persons.
- `grantRole` now checks that a position is in the club, as it does for a person.
- Audit entries use target type `position`; `position.move` stores `{ personId, termId }` before (both `null` when vacant) and `{ personId, termId, date }` after.
- The subject source, `heldPositions` in `src/lib/positions/held.ts`, imports only the database, and `src/lib/permissions` registers it when it loads, so every caller of `can` counts positions without importing the positions module and without a circular import.
