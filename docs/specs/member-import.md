# Import wizard: members and households

Requirements: P1-21 (members and households; payment history is #146)
Issue: #145

## The job

The membership manager brings the club's members, their member records, current terms and households over from the previous system's CSV export, matching each column once and seeing every problem by row before anything is saved.

## Who uses it

The membership manager and anyone with `membership.manage`. ADR 0026: there is no preset for any previous system, so this wizard, with its column matching, preview and error list, is how every club moves its members in.

## The model

- **Import fields**: what a column can be matched to. Person: Name, or First name and Last name (one of them is required), Email. Member record: Call sign, License class, License expiry, ARRL member, ARRL expiry. Term: Membership type, Start date, Expiry date, Status. Household: Household (any text the old system uses to group a household, such as a family number), Household rule (empty or "Primary" for the primary member, otherwise the name of a household rule of the primary's type).
- **A row** is one person with at most one term. A row has a term when it has a membership type; then a start date is required.
- **`member_import`**: one upload: its file name, header, rows, the column matching, its status (`draft`, `queued`, `done` or `failed`), the counts and the errors of the run.
- **`import_mapping`**: a saved column matching with a name, unique in the club, to reuse on the next file.
- **Matching an existing person**: a row is the same person as one already in the club when its call sign matches their member record; else, when its email matches exactly one person's (case ignored); else, only for a row with neither call sign nor email, when the name matches (case and spaces at the ends ignored) exactly one person with no email and no call sign. The call sign decides when it matches, whatever the email says. A matched person is not created again and nothing they already have is overwritten.
- **Matching types and rules**: a membership type or household rule in the file matches the club's by name, case and spaces at the ends ignored. Retired types match too, because past members were on them.

## Acceptance criteria

Part 1 (reading and checking the file, no database):

1. `parseCsv(text)` reads RFC 4180 CSV: comma separated, quoted cells with `""` for a quote and line breaks inside quotes, CRLF or LF line ends, a UTF-8 byte order mark ignored, blank lines skipped. It returns `{ header, rows }` with cells trimmed, or throws `ImportFileError` with `code` `empty` (no header), `unclosedQuote` (with the line), `tooManyRows` (over 5,000 rows) or `duplicateHeader` (two columns with the same name, case ignored).
2. `suggestMapping(header)` matches each import field to the first column whose name, ignoring case, spaces, `_`, `-` and `.`, is one of the field's usual names (for example "Call", "Callsign" and "Call sign" for Call sign; "First name" and "Last name" together for Name when there is no full-name column). A column is matched to at most one field.
3. `checkRows(header, rows, mapping, today)` returns each row as import values and every problem as `{ row, field, code }`, where `row` is the line number in the file (the header is line 1). It reports: no Name (`name:required`); an email without one `@` and a dot after it (`email:invalid`); a call sign that isn't 3 to 12 letters, digits or `/` after trimming and capitalizing (`callSign:invalid`); a license class that isn't a code (`T`, `G`, `E`, `A`, `N`, `P`) or a class name such as "Extra" or "Amateur Extra" (`licenseClass:unknown`); a date that isn't `YYYY-MM-DD` or `M/D/YYYY` (`licenseExpiresOn:invalid`, `arrlExpiresOn:invalid`, `startDate:invalid`, `endDate:invalid`); an ARRL member value that isn't yes or no (Yes, Y, True, 1, X; No, N, False, 0 or empty) (`arrlMember:invalid`); an ARRL expiry without ARRL membership (`arrlExpiresOn:notMember`); a term field without a membership type (`membershipType:required`); a membership type without a start date (`startDate:required`); an expiry before the start (`endDate:beforeStart`); an unknown status (`status:unknown`); a household rule without a household (`household:required`); a call sign or email used by an earlier row (`callSign:repeated`, `email:repeated`); a name used by an earlier row when neither row has an email or call sign (`name:repeated`); a household with no primary member or more than one (`household:primary`, on each of its rows), a household member whose membership type differs from the primary's, case ignored (`membershipType:household`), and a household row without a membership type (`membershipType:required`). A row with several problems lists each; rows come back for every line, with refused values (including repeated ones and an expiry before the start) empty. An empty column name can't be matched.
4. A missing status is worked out from the expiry: `lapsed` when it is before `today`, otherwise `active`. With no status and no expiry, the row's status is null, and `planImport` works out the expiry with `termFor` first, then the status the same way (a type that never expires gives `active`).
5. `mapping` names a header for each field it matches; a mapping without Name, First name or Last name, or naming a header the file doesn't have, throws `ImportFileError` (`code` `mapping`).

Part 2 (the tables, uploads and saved matchings: criteria 6 and 11) and part 2b (planning and running the import):

6. `member_import` and `import_mapping` tables have `club_id` and the club policy, are reached only through `withClub`, and are in the full data export with a plain-word header for each new column. `createMemberImport(tx, actor, fileName, bytes)` reads a file of at most 2 MB (else `ImportFileError` `tooBig`) and keeps it as a `draft`; `getMemberImport(tx, id)` and `listMemberImports(tx)` (newest first, without rows) return only the club's; `setImportMapping(tx, id, mapping)` keeps only known fields and refuses a matching `checkRows` refuses, an import that isn't a draft (`status:notDraft`) and one not in the club (`id:notFound`).
7. `planImport(tx, importId)` runs part 1's checks, then the club's: a membership type that isn't one of the club's, checked even on a row whose term was refused for another reason (`membershipType:unknown`), a retired type on a term that isn't `lapsed` or `cancelled` (`membershipType:retired`), a household rule that isn't a rule of the primary's type (`householdRule:unknown`), a type that doesn't allow households (`membershipType:noHouseholds`), more household members under a rule than its `max_members`, counting the household's current members under it and the file's new ones (`householdRule:full`), a matched primary member already in a household of another type or as someone else's household member, or a matched household member already in a household other than their primary's (`household:differs`), an email that matches more than one person when the call sign didn't match (`email:ambiguous`), a row that matches the same person as an earlier row (`name:samePerson`), and a row matched by email to a person whose member record has a different call sign (`callSign:differs`). It returns the problems and the counts: people new and matched, terms, households, and rows with nothing to add.
8. `startImport(tx, actor, importId)` refuses an import with problems (`problems:exist`) or that isn't a draft (`status:notDraft`), sets it `queued`, writes a `memberImport.start` audit entry with the planned counts and enqueues a `membership.import` job. The job plans again and, with no problems, in its one transaction: creates the new people; fills member records that have no row; creates a household for each household in the file whose primary member isn't already in one, and adds each other member who isn't already in a household to the primary's current household under their rule; then adds each row's term unless the person has a term of that type with that start date, with the household rule and its price for a household member. It sets the import `done` with its counts and writes one `memberImport.run` audit entry with the counts. With problems (the club's data changed after it was queued), it saves nothing but the import's `failed` status, its problems and a `memberImport.run` audit entry saying so. A job that finds the import still a draft fails and is retried; one that finds it done or failed does nothing.
9. Running the same file a second time adds no person, term, household or household member: the counts say every row has nothing to add.
10. The job writes people, records, households, household members and terms directly, not through `createMembershipTerm` and `addHouseholdMember`: those are for new memberships, and refuse retired types and statuses other than `pending` and `active`. It keeps their other rules: a household member's term has their rule and the rule's price (prorated as the type is): the rule the import gives them, or for someone already in a household of the term's type, the rule they hold there; a primary member's term has the type's price. `max_members` is checked with the club's households locked, as `addHouseholdMember` locks its household, so no add elsewhere passes it meanwhile.
11. `saveImportMapping(tx, actor, name, mapping)` saves or replaces a mapping by name, audited as `importMapping.save`; `listImportMappings(tx)` lists them by name.

Part 3 and 4 (the wizard):

12. `/membership/import` is shown to someone with `membership.manage` (anyone else: not found). Step 1 uploads a CSV file of at most 2 MB; a refused file says why. A file that isn't CSV (by its name in the browser; a spreadsheet's or any binary bytes on the server, `notCsv`) or is over 2 MB is refused before anything is saved. Step 2 lists each import field with a select of the file's named columns (or "Not in the file"), each option showing the column's first value, filled from `suggestMapping` or saved column choices the person picks (saying which of their columns this file lacks), with format help for dates, types, statuses, ARRL membership and license classes, a note when one column is chosen for two fields, the list of the file's columns that won't be imported, and an optional name to save the choices. Step 3, the preview, shows the counts, every problem as a table of line, column (with the value in the file) and a plain message saying what to fix, and the first 20 rows as they will be imported (marking rows with problems); with problems there is no Import button, only "Upload a fixed file" and "Back: change the column choices"; a file with no rows says so and can't be imported. Step 4 shows the import queued (with "Check again"), done with the file's name and its counts, or failed with its problems. With `membership.manage`, the officers menu has an "Import members" item.
13. Each step shows the wizard's step list with the current step marked and a "Step n of 4: …" heading under the same page title. All interface text comes from `messages/en-US.json`; the screens use only `src/ui` components and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Upload** (`/membership/import`): file field and "Upload file"; recent imports with their status. Error: refused file (empty, not CSV, too big, unclosed quote, too many rows, repeated column names).
- **Match columns** (`/membership/import/<id>`): a select per field, saved mapping picker, "Preview import". Error: no column for Name.
- **Preview** (`/membership/import/<id>/preview`): counts, sample rows, problems table; "Import members" only when there are no problems.
- **Result** (`/membership/import/<id>/result`): queued (refresh to check), done with counts, failed with problems.
- Loading: no loading files, as on the member pages, so not found keeps its status.

## Settings

None. The 2 MB and 5,000-row limits are code.

## Out of scope

- Payment history (#146) and presets for any previous system (ADR 0026).
- Several terms per person (term history); a row brings one term.
- Changing people already in the club: a matched person's name, email, member record and household stay as they are.
- Undoing an import.

## Open questions

None.

## Assumptions

- Built in five pull requests: part 1 (this spec, reading and checking the file), part 2 (the tables, keeping uploads and saved matchings), part 2b (planning and the job), part 3 (upload and matching screens), part 4 (preview and result screens).
- Dates are `YYYY-MM-DD` or US `M/D/YYYY`, the forms US spreadsheet exports use; day-first dates are not accepted, because `3/4/2027` can't be told apart.
- A row's term gets the dates in the file, not ones worked out with `termFor`, because the old system's dates are the record; with no expiry date, the expiry is worked out with `termFor` from the start date. The price is the type's (or household rule's) price from `termFor`, since the payments themselves come with #146.
- Part 3: the screens are reached by their address until part 4 adds the "Import members" menu item, so the menu never leads to a step that isn't built yet.
- Part 3: server actions accept bodies of up to 3 MB (`next.config.ts`), so a 2 MB file and its form fit; the browser refuses a larger file first.
- Part 3: interface words use "column choices" rather than "mapping".
- A household rule named "Primary" can't be chosen in a file, because that word marks the primary member.
- A matched person who is already in another household is refused (`household:differs`) rather than moved, so the file never splits a household; the manager changes it on the member page or in the file.
- The status column accepts the term statuses by name (Active, Grace, Lapsed, Cancelled, Pending), and "Current" as active and "Expired" as lapsed.
- Matching by name is only for rows and people with neither call sign nor email, so a re-run of a file without them still makes no duplicates; the preview counts matched people so the manager sees it.
- The import is audited with one entry holding the counts, not one entry per person. Keeping a draft upload is not audited: it changes no member data, and the run's entry names the import.
- An import keeps the file's rows in the database (not on the uploads volume), so the job reads them in its own transaction and the full data export includes them.
- 5,000 rows and 2 MB are far more than any club's roster and keep the job's one transaction short.
