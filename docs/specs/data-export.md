# Full data export

Requirements: P0-16
Issue: #32

## The job

An administrator downloads all of the club's data as CSV and JSON, so the club can open it in a spreadsheet or take it elsewhere.

## Who uses it

People whose roles hold the `admin.export` permission (the default administrator role).

## Acceptance criteria

1. The `export.create` job writes one zip for the club with `<table>.csv` and `<table>.json` for each exported table: club, person, position, position_term, role, role_permission, role_grant, membership_type, household_rule, household, household_member, membership_term, application_field, application, application_event, setting, audit_entry, payment, refund, payout and payment_event.
2. Each CSV's header row uses the plain-word column names under `dataExport.columns` in `messages/en-US.json`; a unit test checks that every exported column has one.
3. CSV is UTF-8 with a byte order mark, uses CRLF line ends and RFC 4180 quoting (a field with a comma, quote or line break is quoted, quotes doubled), and writes timestamps as ISO 8601 in UTC and dates as YYYY-MM-DD.
4. Secret settings (`is_secret`) are never exported, and neither are the sign-in tables (user, session, account, verification, passkey, two_factor, wrong_code), which hold tokens and keys or short-lived sign-in attempts. A unit test fails when a table is added to the schema without being exported or excluded.
5. The export holds only the job's club: it reads through the job's `withClub` transaction and filters on the club.
6. `/admin/export` needs `admin.export` (anyone else gets 404). "Start export" records `export.start` in the audit log and queues the job; the page shows the latest export's job status, refreshes itself while it waits or runs, and offers "Download export" once it has completed.
7. One export at a time: while one waits or runs, "Start export" is unavailable with the reason next to it, and the server queues nothing.
8. `/admin/export/download` needs `admin.export`, sends the latest export as a zip and records `export.download`; without the permission it answers 404. If the file is gone, it goes back to the export page, which says so.
9. A unit test exports sample data (callsign N0CALL), unzips it with `unzip` and parses the CSV back to the same values.

## Screens and states

- **Export** (`/admin/export`): heading, what the export holds, "Start export".
  - Empty: no export yet, says so.
  - Waiting / running: a status badge with the word, refreshed every few seconds; "Start export" is unavailable, with the reason.
  - Failed: a danger badge and the advice to start again.
  - Completed: a success badge, when it was written, "Download export" as the main action and "Start a new export" beside it.
  - Error: a start that fails, or a download whose file is gone, shows an alert.

## Settings

None. The zip is written in the club's folder on the uploads volume (`uploads.path`), which the web app and the worker share.

## Out of scope

- Uploaded files (the club logo) and the master key: those are in the backup (P0-14).
- Importing an export.
- Choosing tables or a date range.

## Assumptions

- The export permission is a new `admin.export` in the admin module, given to the default administrator role. No migration adds it to roles that already exist: no release is tagged yet, and the upgrade test requires existing rows to stay unchanged.
- Only the newest export is kept: a new export removes the club's older zips, so member data doesn't pile up on disk.
- JSON files keep the database column names (snake_case) as keys and the stored values; CSV uses the plain-word headers. Headers come from US English, the only message file.
- A CSV text cell starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading `'` so a spreadsheet doesn't run it as a formula; the JSON file keeps the exact value.
- The zip is written with Node's own zlib (deflate and CRC-32), so no new library is needed.
- Download offers the newest export only, once it has completed; earlier ones are gone (see above).
