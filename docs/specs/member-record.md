# Member record: license details and ARRL status

Requirements: P1-14
Issue: #123

## The job

The membership manager keeps each member's call sign, license class and expiry, and ARRL membership, so the club can see who is licensed and what share of its voting members belong to the ARRL.

## Who uses it

- The membership manager and anyone with `membership.manage`: edit the record.
- Officers and anyone with `membership.view`: look at a member's page.
- Later features: the dashboard tile (the share of voting members in the ARRL), the FCC license checks (rest of P1-15, which sets the refresh date) and membership cards (P1-16).

## The model

- **`member_record`**: at most one row per person, holding `call_sign`, `license_class`, `license_expires_on`, `arrl_member`, `arrl_expires_on` and `fcc_refreshed_at`. A person with no row has an empty record (no call sign, not an ARRL member).
- **License class** is the FCC operator class code, as in `fcc_license`: `T` (Technician), `G` (General), `E` (Amateur Extra), `A` (Advanced), `N` (Novice) or `P` (Technician Plus). Screens show the name, not the code.
- **ARRL member** is yes or no. An ARRL membership is **current** when it is yes and its expiry is empty or today or later.

## Acceptance criteria

1. A `member_record` table has `club_id`, the club policy, and columns `person_id` (unique in the club), `call_sign`, `license_class`, `license_expires_on`, `arrl_member` (not null, default false), `arrl_expires_on`, `fcc_refreshed_at`, `created_at` and `updated_at`. The database rejects a person from another club, a call sign used by another person in the club, a call sign that isn't 3 to 12 capital letters, digits or `/`, a license class that isn't one of the six codes, and an ARRL expiry when `arrl_member` is false.
2. `getMemberRecord(tx, personId)` returns the person's record, or an empty record (all null, `arrlMember` false) for a person in the club with no row, or null for a person not in the club.
3. `updateMemberRecord(tx, actor, personId, changes)` changes any of `callSign`, `licenseClass`, `licenseExpiresOn`, `arrlMember` and `arrlExpiresOn`, creating the row if there is none. It trims and capitalizes the call sign, treats an empty string as none, and throws `MembershipError` naming the field for a bad call sign (`callSign:invalid`), a call sign another person has (`callSign:taken`), an unknown class (`licenseClass:unknown`), a date that isn't a calendar date (`licenseExpiresOn:invalid`, `arrlExpiresOn:invalid`), an ARRL expiry without ARRL membership (`arrlExpiresOn:notMember`), and a person not in the club (`personId:notFound`). It writes one `memberRecord.update` audit entry with the changed fields before and after, and writes nothing when nothing changed. Turning ARRL membership off clears its expiry.
4. `arrlShare(tx)` returns `{ voting, arrl, share }`: the number of voting members (as in `rosterCounts`), how many of them have a current ARRL membership, and `arrl / voting` (null when no one votes). With 4 voting members, of whom 1 is an ARRL member with no expiry, 1 with an expiry in the future and 1 with an expiry in the past, plus a non-voting ARRL member, it returns `{ voting: 4, arrl: 2, share: 0.5 }`.
5. Cross-club isolation: a record from another club is not returned, changed or counted.
6. `member_record` is in the full data export (#32), with a plain-word header for each new column.
7. A member page at `/membership/members/<person id>` is shown to someone with `membership.view` and answers not found to anyone else and for a person not in the club. It shows the person's name, their record (call sign, license class by name, license expiry, ARRL membership and its expiry, when FCC data was last refreshed, or "Never"), their terms (type, start and expiry dates, status; newest first; or "No terms yet") and their current household (each member's name and whether they are the primary member or the household rule they are covered as; or "Not in a household"). The browser tab title names the person.
8. With `membership.manage`, the member page links to an edit page at `/membership/members/<person id>/edit` with fields for the five editable values. Saving calls `updateMemberRecord`, so it is audited; an unticked ARRL member box clears the ARRL expiry; a refused value shows an error summary and the field's error, keeping what was typed; success returns to the member page with a "Saved" message. Without `membership.manage`, the edit page answers not found and the save action changes nothing.
9. All interface text comes from `messages/en-US.json`; both pages use only `src/ui` components and design tokens, and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Member page**: heading with the person's name and call sign; three sections (License and ARRL, Terms, Household). Empty states: "No call sign", "No terms yet", "Not in a household"; FCC refresh "Never". After a save, a success alert. A person not in the club, or a viewer without `membership.view`: the not-found page.
- **Edit page**: call sign (text), license class (select, with "None"), license expiry (date), ARRL member (checkbox), ARRL expiry (date), Save and Cancel. Error: an alert listing each problem with a link to its field, and the field's own error message.
- Loading: no loading file, as for the positions pages: a loading file would make Next send 200 before the permission check can answer not found. The previous page stays until the member page is ready.

## Settings

None.

## Out of scope

- The members list (roster, #143); the member page is reached by its address until then.
- Filling or checking the record from the FCC data, and setting `fcc_refreshed_at` (rest of P1-15, after #124).
- The dashboard tile itself; this issue provides `arrlShare`.
- Editing the person's name or email, terms and households from these pages.

## Open questions

None.

## Assumptions

- Built in three pull requests: the table, functions, export and spec first (#168); the member page second (#174); the edit page third.
- The record is its own table, not columns on `person`, so a person's identity stays separate from their license details and the record's audit entries name only it. A person can have a record without a term (an applicant who has been approved but not yet paid).
- A call sign is unique within a club, so two people can't claim the same license; it is not unique across clubs.
- The license class is stored as the FCC's code so the FCC refresh can compare it directly; class names are interface text.
- `fcc_refreshed_at` is a timestamp the FCC refresh will set; nothing in this issue writes it.
- "Voting members" are those `rosterCounts` counts as voting (a current voting term). Expiry is compared with the database's current date.
- An ARRL expiry is optional because the ARRL offers life membership.
- The call sign rule (3 to 12 of `A`–`Z`, `0`–`9`, `/`) is the one applications use.
- Audit entries are under `memberRecord.update`, with `targetType` `member_record` and the person ID as `targetId`, since a record has one per person.
- A refused save shows one problem at a time, because `updateMemberRecord` stops at the first bad value.
- The edit page's answers come back in the address after a refused save, as on the move position page; call signs and license dates are public FCC data.
- The edit form is a plain server form, so the ARRL expiry field shows even when the box is unticked; its help says it is only for ARRL members.
