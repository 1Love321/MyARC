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

11. Part 2: `/roster` answers every viewer at one address. Signed out, it uses the public page layout and links to sign-in; signed in, it uses the signed-in shell with Roster selected. From 40em up it shows a table with a column for each field in `rosterFor`'s `fields`, in roster order, and a row per listed member; on a phone, one card per member (MemberCard), headed by the first field. The license class shows by name, an address with its line breaks, an email as a mail link and a phone as a call link without its extension. An empty or hidden value shows "Not shown", so the two can't be told apart. For a viewer with `membership.view`, a name links to the member page. Someone who needs strong sign-in without it goes to sign-in security first, as on every signed-in page.
12. With no field the viewer may see, the page says the roster isn't shared (signed out: "Members can sign in to see it", with the sign-in link) and shows no table; with fields but no listed member, it says there are no current members yet.
13. The page's HTML, including the data sent for the browser's components, holds no value the viewer may not see: end-to-end tests check it signed out, signed in without `directory.view`, as a member and as the board.
14. The menu has a Roster item for anyone with `directory.view`.
15. All interface text comes from `messages/en-US.json`; the page uses only `src/ui` components and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes, signed out and as a member.

16. Part 3: `/admin/roster` (menu: Roster visibility, in the officers group, permission `membership.manage`) explains the three levels once, then shows one select per field (Public, Members only or Board only) with the club's current setting selected, and a note on email, phone and address that members can hide them. Saving calls `setRosterVisibility`, so it is audited, and shows "Roster visibility saved" above the form with the fields now shown to the public (or that none are). Anyone without `membership.manage` gets not found; a save after the permission is gone changes nothing and says so.
17. `/account/roster` (menu: Roster privacy, for everyone signed in while the directory module is on) shows three boxes, Hide my email address, Hide my phone number and Hide my address, ticked as the person last chose, each saying who sees that detail now, and says officers who see every field still see what is hidden. Saving calls `setRosterPreference` for the signed-in person only, so it is audited, and shows a success message naming what is hidden, with a link to the roster. With the directory module off, the page answers not found and a save changes nothing.
18. End-to-end tests: the membership manager makes a field public and a signed-out visitor then sees the roster; a member gets not found on the visibility screen; a member hides their email, sees it still ticked after a reload, and another member's roster no longer holds it; with the directory module off the privacy page answers not found. Both screens pass the axe WCAG 2.2 AA checks on phone and desktop.

19. Part 4: `updateMemberContact(tx, actor, personId, { phone, address })` trims each value, keeps an address's line breaks as `\n`, treats an empty value as none, writes one `memberContact.update` audit entry (target type `person`) with what changed, writes nothing when nothing changed, and throws `MembershipError` `phone:tooLong` (over 40 characters), `address:tooLong` (over 500) or `personId:notFound`.
20. The member page shows a Contact section (email, phone, address, each "Not recorded" when empty, and "Hidden from other members" under each detail the member hides, empty or not) only to a viewer with `directory.viewAll`; for anyone else the section and its values are not in the page.
21. The member edit page has Phone and Address fields for a viewer with `directory.viewAll`; saving stores them with `updateMemberContact` in the same transaction as the record, and the save action changes them only for such a viewer. The fields cap their length at 40 and 500 characters. A refused save shows the field's error and says phone and address went back to what is saved; phone and address are never put in the page's address. The edit button sits in the member page's heading, since it edits every section.
22. End-to-end tests cover a save with a refused phone, the saved values on the member page, and a viewer with `membership.view` but not `directory.viewAll` seeing no contact details; axe passes on phone and desktop in light and dark.

## Screens and states

- **Roster** (`/roster`): heading, a sentence on what the viewer sees, the member count and the table. Empty: "No current members to show yet." Nothing shared: the not-shared sentence (signed out, with the sign-in link). Loading: "Loading the roster…". Error: an alert saying the roster couldn't be loaded, with Try again.
- **Roster visibility** (`/admin/roster`): heading, what the levels mean, a select per field, Save visibility; the result shows above the form. Success: a success alert. Error: a danger alert, nothing saved (no permission any more, or a server failure).
- **Roster privacy** (`/account/roster`): heading, a fieldset of three boxes with the board note, Save privacy choices. Success: a success alert linking to the roster. Error: a danger alert, nothing saved.
- Neither has a loading file, as for the strong sign-in settings page: each reads one setting or row.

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

- The empty-roster sentence isn't covered end to end: the shared end-to-end club always has members. The nothing-shared state is tested in `e2e/roster-visibility.spec.ts`, which runs with the branding tests because it changes club-wide visibility.
- The roster page is under `src/app/(public)/roster/` because it answers signed-out visitors; signed in, it draws the signed-in shell around the same table.
- Built in parts: part 1 the columns, table, setting, permission, functions, export and tests; part 2 the roster page; part 3 the visibility screen and the member's privacy page; part 4 phone and address on the member page and its edit page.
- Contact details on the member page follow the roster's board rule (`directory.viewAll`), not `membership.view` alone, so the two never disagree about who sees a phone or address.
- After a refused save, Phone and Address start again from what is stored: they are personal, so they aren't carried in the address like the license fields.
- "Board" is a permission, `directory.viewAll`, not a position flag: roles are data (P0-08) and positions already receive roles. Administrator and Membership manager have it by default because they can already see every member's page.
- A signed-in person without `directory.view` sees what the public sees.
- A member's own hidden fields are hidden from them on the roster too, so they can check what others see.
- A hidden field is hidden from the public as well as from members, even when the club marks that field public.
- Phone and address are free text on `person`, not structured columns: clubs format them in many ways, and the roster only shows them. Address allows line breaks.
- The visibility map is one setting, not a table, because it is club configuration (ADR 0003, settings in the database).
- A row with no visible value is left out, so the public roster doesn't show empty rows for members whose public fields are empty.
- A person with terms of several current types shows the first type by name.
- The roster query selects only the fields the viewer may see, so a hidden value never leaves the database; part 2's tests check the page's HTML for hidden values.
- The level is called "Board only", the requirement's words, but the screens describe it as officers allowed to see every roster field, since who holds `directory.viewAll` is a club decision and need not match the bylaws' board.
- A save after `membership.manage` is gone lands on the visibility screen with "Nothing was saved" and no form; anyone can reach that message by typing its address, and it shows no club data.
- The board can't yet be given `directory.viewAll` from a screen: there is no roles screen yet, so the visibility screen says which roles have it.
- The privacy page is in the directory module, so it goes away with the roster when the module is off.
- `can` answers no when the directory module is off, so with the module off every viewer gets the public roster.
