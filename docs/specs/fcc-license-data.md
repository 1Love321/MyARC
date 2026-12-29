# FCC license data: weekly bulk import

Requirements: P1-15 (the weekly refresh; flagging changed licenses is a later issue)
Issue: #124; checked against the real files in #169

## The job

The worker keeps a local copy of the FCC's amateur license data, refreshed weekly from the FCC's bulk download, so call sign lookups need no live call to the FCC.

## Who uses it

No one directly. The worker runs it; administrators see its runs on the background jobs page. Later features (membership applications, license checks) read the table.

## Acceptance criteria

1. A table `fcc_license` holds one row per call sign: `call_sign` (primary key), `name`, `license_class` (the FCC operator class code, such as `E`, or null), `status` (the FCC license status code, such as `A`), `granted_on`, `expires_on`, `cancelled_on` (dates or null) and `updated_at`.
2. The table has no `club_id`: it holds only public FCC data, the same for every club. Every club may read it; only a transaction that set `app.fcc_import` (the import) may write it. `src/db/schema.test.ts` lists it as allowed without `club_id`, and the data export leaves it out (a test checks every table is exported or excluded).
3. `readZipEntries(path)` lists a zip file's entries from its central directory (including zip64) and `zipEntryChunks(path, entry)` streams one entry's unpacked bytes. When the bytes don't match the entry's CRC-32 and size, or the file is cut short, it throws: the file did not unpack completely.
4. `importLicenses(tx, zipPath)` streams `HD.dat`, `EN.dat` and `AM.dat` out of the zip line by line (never the whole file in memory), joins them on the FCC's unique system identifier, and replaces every row of `fcc_license` inside `tx`, one import at a time. Lines that are blank, of another record type or too short are skipped and counted. A call sign with several licenses keeps the active one, then the newest grant. It returns counts (lines read per file, lines skipped, licenses loaded).
5. If the zip lacks one of those files, a file fails its check, it holds no licenses, or it would load fewer than half the licenses already in the table, `importLicenses` throws and, because the work is in one transaction, the previous data stays in place.
6. `downloadFile(url, dest)` streams the download to disk. If it is interrupted, the next try sends `Range` and `If-Range` and appends to the partial file; if the server answers with the whole file, it starts over; if it answers 416 because the partial file is already whole, that file is used. A download that ends short of its stated length throws and keeps the partial file for the next try.
7. The `fcc.import` job may run for up to 4 hours per try (a new `expireSeconds` retry option in `src/lib/jobs`; the default stays pg-boss's 15 minutes). It downloads the file from the `fcc.licenseDataAddress` setting into a folder named after the job, imports it in the job's transaction, logs the counts, and removes the folder. A retry of the same job resumes the download.
8. The worker schedules `fcc.import` weekly (Mondays at 04:00 in the club's time zone) for the first club, as it does backups.
9. The background jobs page shows the job as "Update FCC license data".
10. Tests use a small fixture shaped like the FCC's files, served from a local HTTP server; no test downloads from the FCC.

## Screens and states

No new screen. The job's runs, their state and last error appear on `/admin/jobs` (docs/specs/jobs-status.md).

## Settings

- `fcc.licenseDataAddress`: the address of the FCC's weekly amateur license file. Default `https://data.fcc.gov/download/pub/uls/complete/l_amat.zip`.

## Out of scope

- Flagging expired or changed licenses to the membership manager and updating member records (the rest of P1-15).
- Daily transaction files; only the weekly complete file is loaded.
- An admin screen field for the address; it is changed through the settings API until a later issue adds one.
- Call sign lookup screens.

## Open questions

None blocking. The FCC's ULS Public Access Database Definitions could not be read: www.fcc.gov refused automated access (HTTP 403, "Access Denied" from its CDN) on December 29, 2026. The layout was checked against a real file instead; see Assumptions.

## Assumptions

- **Checked against a real file, December 29, 2026** (issue #169): `l_amat.zip` downloaded from the default address `https://data.fcc.gov/download/pub/uls/complete/l_amat.zip` (193,293,587 bytes, created by the FCC on December 27, 2026). It holds `HD.dat`, `EN.dat` and `AM.dat` (plus `CO`, `HS`, `LA`, `SC`, `SF` and a `counts` file, not loaded). Pipe-delimited, no header line, lines end in CRLF, dates `MM/DD/YYYY`. Every HD line has 59 fields, EN 30, AM 18. Fields used (1-based): HD 2 unique system identifier, 5 call sign, 6 license status (`A`, `C`, `E`, `T` seen), 8 grant date, 9 expired date, 10 cancellation date; EN 2 identifier, 6 entity type (`L` for the licensee), 8 entity name, 9 first name, 10 middle initial, 11 last name, 12 suffix; AM 2 identifier, 6 operator class (`E`, `A`, `G`, `P`, `T`, `N` or blank). The values in these positions match what each field should hold. **Not checked against the FCC's documentation:** the Public Access Database Definitions on www.fcc.gov could not be read (the site refused automated access), so the field meanings rest on the real data and on memory of that document. The positions live in `src/lib/fcc/records.ts`.
- The real file loaded (December 29, 2026, the development database on the cloud machine, a 256 MB heap cap) in about 2 minutes: lines read HD 1,705,823, EN 1,705,824, AM 1,703,562; 1 line skipped (an HD record with no call sign); 1,611,427 licenses (call signs) loaded. The `counts` file in the zip lists 1,705,824 lines for both HD and EN, and 1,703,562 for AM. No part of the real file is committed; the tests use made-up lines in the same layout.
- The table is shared, so one row-level-security policy lets every club read it, and a second lets a transaction write it only after it sets `app.fcc_import` to `on`, which only `importLicenses` does. This guards against app code writing it by mistake, not against code that sets the flag on purpose. This is the second table without `club_id`, after `club`, as the issue asks; ADR 0002 (Proposed) says "a club ID on every row", and this spec records the exception rather than changing that ADR.
- **Checked against a real file, December 29, 2026:** the files are UTF-8 (every line of HD, EN and AM decodes as UTF-8; accented names such as `ò` appear as two-byte sequences), so they are read as UTF-8. A byte that is not valid UTF-8 becomes U+FFFD instead of failing the import. NUL bytes are dropped.
- The job's transaction (opened by `registerHandler`) is open but idle during the download, as for backups; `src/lib/jobs` has no way yet to run a handler outside a transaction.
- The job is scheduled for the first club, so only that club's background jobs page shows its runs. In a single-club install that is every administrator; a hosted install will need an install-level view.
- Imports take a transaction-level advisory lock, so two at once (a retry and a scheduled run) load one after the other.
- The name is the first, middle initial, last name and suffix joined when there is a last name, otherwise the entity name. The licensee's entity record (type `L`) is preferred.
- The file is downloaded to a temporary folder (`os.tmpdir()/myarc-fcc/<job id>`), not a volume: a recreated container loses only a partial download. Folders of earlier jobs are removed when a new job starts.
- The load uses temporary staging tables and batched inserts of 1,000 rows, then one `delete` and `insert ... select`, so readers see the old rows until the transaction commits. It does not use `truncate`, which would block readers.
- The half-the-rows guard protects against a short or wrong file; an administrator can clear the table to load a smaller file deliberately.
- The schedule is fixed in code (Mondays 04:00, club time zone), after the FCC's weekend refresh of the weekly files; it is not a setting.
- Retries: 3, starting at 30 minutes, with backoff. A try may run 4 hours before pg-boss counts it as failed. Loading 300,000 synthetic licenses took about 20 seconds on the cloud machine that built this, with a 96 MB heap cap; it was not timed on a Raspberry Pi. The real file (1.6 million licenses) took about 2 minutes on the cloud machine; see above.
- This ships in two pull requests: the table, zip reader and import (criteria 1 to 5), then the download, the job, its setting and schedule (criteria 6 to 10).
