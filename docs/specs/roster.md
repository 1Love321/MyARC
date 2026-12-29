# Roster and field visibility

Requirements: P1-17, P1-18
Issue: #143

## The job

The club decides who sees each roster field, and each member can hide their own phone, email or address from other members, so the roster shares only what people agreed to share.

## Who uses it

- The public (signed out): sees only fields the club marks public.
- Members (anyone with `directory.view`, which the Member role has): see public and members-only fields, except what a member hides.
- The board (anyone with the new `directory.viewAll`, which the Administrator and Membership manager roles have; the club grants it to board positions): sees every field, hidden ones included.
- The membership manager (`membership.manage`): sets each field's visibility.
- Every signed-in person with a person record: hides their own phone, email or address.

## The model

- **Roster fields**, in order: name, call sign, license class, membership type, email, phone, address. Name and email are on `person`; call sign and license class on `member_record`; membership type is the type of the person's current term (the first by name when there are several).
- **Phone** and **address** are new optional columns on `person`: `phone` (up to 40 characters) and `address` (up to 500 characters, line breaks allowed).
- **Visibility** of a field is `public`, `members` or `board`, kept in the `roster.visibility` setting.
- **`roster_preference`**: at most one row per person, with `hide_email`, `hide_phone` and `hide_address` (each not null, default false) and `updated_at`. No row means nothing hidden.
- **Viewer level**: `board` with `directory.viewAll`; else `members` with `directory.view`; else `public`, including signed out. A field reaches a viewer when the viewer's level is at least the field's visibility and, below `board`, the member hasn't hidden it.
- **Listed**: every person with a current term (as `rosterCounts` counts them) who has at least one field the viewer may see with a value.

## Acceptance criteria

1. `person` has nullable `phone` and `address` columns; the database rejects a phone over 40 characters and an address over 500. Both are in the full data export with plain-word headers.
2. A `roster_preference` table has `club_id`, the club policy, `person_id` (unique in the club; a person from another club is rejected), `hide_email`, `hide_phone`, `hide_address` and `updated_at`, and is in the full data export with a plain-word header for each new column.
3. The `roster.visibility` setting maps each of the seven fields to `public`, `members` or `board`. Its default is `members` for name, call sign, license class, membership type and email, and `board` for phone and address. Saving a map with a missing field or an unknown level is refused.
4. `directory.viewAll` is a permission in the catalog with a description in the message file; the Administrator and Membership manager default roles have it.
5. `setRosterVisibility(tx, actor, visibility)` saves the setting (audited as `setting.update`) and throws `MembershipError` (`visibility:invalid`) for a bad map; `getRosterVisibility(tx)` returns it.
6. `getRosterPreference(tx, personId)` returns the person's three choices (all false with no row), or null for a person not in the club. `setRosterPreference(tx, actor, personId, changes)` changes any of `hideEmail`, `hidePhone` and `hideAddress`, creating the row if needed, writes one `rosterPreference.update` audit entry with what changed before and after, writes nothing when nothing changed, and throws `MembershipError` `personId:notFound` for a person not in the club.
7. `rosterViewerLevel(tx, personId | null)` returns `public`, `members` or `board` as in the model.
8. `rosterFor(tx, viewerPersonId | null)` returns `{ level, fields, rows }`: `fields` lists the fields the viewer's level may see, in roster order, and each row holds only those fields (a hidden or empty value is null), plus `personId` only for a viewer with `membership.view`. Rows are ordered by the first visible field, so a hidden name can't be inferred from the order.
9. Tests cover every viewer (signed out, a signed-in person without `directory.view`, a member, the board) against every visibility of every field, and every hide choice against every viewer: a field is present exactly when the model says so. A person without a current term, and a person of another club, is never listed.
10. Cross-club isolation: another club's visibility, preferences and members don't change or appear in a club's roster.

The roster page, the visibility screen and the privacy page are specified in parts 2 and 3 below as they are built.

## Screens and states

Parts 2 and 3. Part 1 has no screen.

## Settings

- `roster.visibility`: `{ name, callSign, licenseClass, membershipType, email, phone, address }`, each `public`, `members` or `board`. Default: `members` for all but phone and address, which are `board`. Nothing is public until the club chooses, so a new install shares nothing with the public.

## Out of scope

- Roster export to CSV and PDF (#144).
- Hiding name, call sign, license class or membership type (P1-18 names only phone, email and address).
- Editing phone and address from the import wizard (#145).
- A "board" flag on positions: the board is whoever the club grants `directory.viewAll` to.

## Open questions

None.

## Assumptions

- Built in parts: part 1 the columns, table, setting, permission, functions, export and tests; part 2 the roster page; part 3 the visibility screen and the member's privacy page, and editing phone and address on the member edit page.
- "Board" is a permission, `directory.viewAll`, not a position flag: roles are data (P0-08) and positions already receive roles. Administrator and Membership manager have it by default because they can already see every member's page.
- A signed-in person without `directory.view` sees what the public sees.
- A member's own hidden fields are hidden from them on the roster too, so they can check what others see.
- A hidden field is hidden from the public as well as from members, even when the club marks that field public.
- Phone and address are free text on `person`, not structured columns: clubs format them in many ways, and the roster only shows them. Address allows line breaks.
- The visibility map is one setting, not a table, because it is club configuration (ADR 0003, settings in the database).
- A row with no visible value is left out, so the public roster doesn't show empty rows for members whose public fields are empty.
- A person with terms of several current types shows the first type by name.
- The roster query selects only the fields the viewer may see, so a hidden value never leaves the database; part 2's tests check the page's HTML for hidden values.
- `can` answers no when the directory module is off, so with the module off every viewer gets the public roster.
