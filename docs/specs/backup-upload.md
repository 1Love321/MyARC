# Backup upload to S3-compatible storage

Requirements: P0-14 (the optional upload; the backups themselves are in [backups.md](backups.md))
Issue: #30 (two pull requests: part 1, the upload and the connection test (#76); part 2, the settings screen in the admin area from #21)

## The job

After each backup, the worker copies the archive to an S3-compatible bucket the administrator chose, so a backup survives the loss of the machine.

## Who uses it

The administrator who runs the install, on the Backup storage page of the admin area.

## Acceptance criteria

1. `backup.storage` holds `{ enabled, endpoint, region, bucket, accessKeyId }`, default `{ enabled: false, endpoint: "", region: "", bucket: "", accessKeyId: "" }`, so upload is off by default. `backup.storageSecretKey` is a secret setting (encrypted at rest). The endpoint is empty (Amazon S3) or an `http` or `https` URL without a username or password. No storage setting is read from an environment variable.
2. When `backup.storage.enabled` is true, a successful `backup.create` job, and `docker compose run --rm worker backup`, enqueue one `backup.upload` job with the archive's file name; when it is false, nothing is enqueued.
3. The `backup.upload` handler sends the archive from the backups volume with `@aws-sdk/client-s3` `PutObject`, under its file name as the key, to the club's bucket. It is registered in the worker with 5 retries (5 minutes apart, doubling, at most an hour). A refused or failed upload fails the job with a message that names the bucket and holds the storage service's answer, never the secret key, so the queue retries it and a failed job shows why.
4. A `backup.upload` job whose file name is not a backup archive name, or whose archive is gone, fails without contacting the storage service.
5. `testBackupStorage(clubId)` writes a small `myarc-connection-test.txt` object with the saved settings and returns `{ ok: true }`, or `{ ok: false, reason, detail }` where `reason` is `notConfigured` (bucket, access key ID or secret key empty), `unreachable` (no answer from the endpoint), `refused` (the keys were refused), `noBucket` (no such bucket) or `failed` (any other answer), and `detail` is the service's message without the secret key. The screen turns `reason` into a plain sentence.
6. Tests run the S3 client against a local HTTP server standing in for the storage service; no real bucket is used.

Part 2 (the screen):

7. `/admin/backups` shows the Backup storage page to people with `admin.settings`, inside AppShell, with a "Backup storage" item under Officers in the menu. Anyone else gets a not-found page; anyone signed out goes to the sign-in page.
8. The page has a form with "Upload each backup to storage" (off by default) and fields for endpoint, region, bucket, access key ID and secret key. The secret key field is never filled in: it says whether a key is saved, and leaving it empty keeps the saved key. "Save storage settings" saves them with `saveBackupStorage`, which checks `admin.settings` and writes both settings and their audit entries in one transaction.
9. A save that can't be accepted changes nothing and says which field to fix, keeping what was typed (except the secret key): an endpoint that is not an `http` or `https` URL, or, with upload on, an empty bucket, access key ID or secret key.
10. "Test connection" runs `testBackupStorage` with the saved settings and shows "Connected" or a plain sentence for each failure reason, with the service's own message.
11. Playwright with axe (WCAG 2.2 AA) passes on the page, light and dark: the form and its error state in the phone and desktop projects; the saved, connected and test-failed states on desktop, against a local stand-in storage service, because they change the club's settings. Screenshots are saved in `screenshots/`.

## Screens and states

Backup storage (`/admin/backups`, Form page type): the storage form, then a "Check the connection" section with the "Test connection" button.

- Empty: upload off, fields empty, the secret key field says no key is saved.
- Saving and testing: the button says "Saving…" or "Testing the connection…" and can't be pressed again until the answer comes (`isUnavailable`, as on the sign-in screen; React Aria's `isPending` leaves an unlabelled live-region element that axe reports).
- Saved: a success alert under the Save button, focused for screen readers.
- Error: a danger alert naming the field to fix, the field marked invalid with how to fix it; nothing is saved.
- Tested: a success alert ("Connected") or a danger alert with the plain reason and the service's message.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `backup.storage` | `{ enabled, endpoint, region, bucket, accessKeyId }` | off, all empty | no |
| `backup.storageSecretKey` | text | `""` | yes |

## Out of scope

Pruning old archives in the bucket (use the bucket's lifecycle rules), downloading from the bucket to restore, multipart upload of archives over 5 GB, encrypting archives, and settings screens for `backup.schedule` and `backup.keep`.

## Assumptions

- The library choice is recorded in [ADR 0024](../adr/0024-s3-client.md).
- The issue's browser settings and "Test connection" button need a signed-in admin area, which #21 builds; an unprotected page that edits storage keys is not acceptable. So the issue was split, as the email transports were (#16, #27): part 1 did the work behind the screen, and #21 was added to the issue's dependencies for part 2.
- Part 2: the page needs `admin.settings` to open, not only `admin.access`: it is about where the club's backups and master key go, and there is no read-only view worth showing.
- Part 2: the secret key is never sent to the browser. An empty secret key field keeps the saved key; there is no way to clear it other than turning upload off, which stops its use.
- Part 2: "Test connection" tests the saved settings, so it is a separate button below the form, and the page says to save first.
- Part 2: the page has no loading state (`loading.tsx`), like `/admin`: a loading boundary streams the page, which sends a 200 status before the page can answer not found.
- Part 2: both settings are written in the one `withClub` transaction, which rolls back on any error; that is tested in the settings and tenancy specs, so the save test does not force a failure between the two writes.
- Part 2: the save alert stays shown when a connection test runs below it; each answer is about its own button.
- Part 2: a refused save names the field first ("Endpoint: …"), so the alert under the button points back to it.
- Part 2: the form keeps its values after a failed save by answering in place (`useActionState`), unlike the module switches, which reload the page.
- With an endpoint set, the client uses path-style addresses (`<endpoint>/<bucket>/<key>`), which MinIO, Backblaze B2, Cloudflare R2 and Wasabi accept; with no endpoint it uses Amazon S3's usual addresses. An empty region is sent as `us-east-1`, and the client follows Amazon's redirect to a bucket in another region (`followRegionRedirects`).
- The client sends checksums only where the service requires them (`requestChecksumCalculation: "WHEN_REQUIRED"`), because several S3-compatible services refuse the newer default checksums. It ignores endpoint URLs, FIPS, dual-stack and defaults-mode values from the environment and AWS config files, and makes one attempt per call (`maxAttempts: 1`): the job queue does the retrying, so each try shows on the job.
- A connection waits at most 10 seconds. An open request fails after 15 seconds of silence for the connection test (it reports `unreachable`) and 2 minutes for an upload, so a silent endpoint never hangs the button or the job, and a large archive is not cut off while it is still moving.
- A job with a bad file name or a missing archive is still retried like any failed upload; it never contacts the service, and the retries end within hours.
- The tests cover the scheduled `backup.create` handler queueing the upload; the `backup` command calls the same `queueBackupUpload` and is not tested separately.
- The pull request is about 550 changed lines (lockfile excluded), over the usual 400; about 270 of them are tests.
- One `PutObject` sends the whole archive, which allows up to 5 GB; a club's backup is far smaller.
- The object key is the archive's file name, at the top of the bucket. Old archives in the bucket are left to the bucket's lifecycle rules (the guide says so).
- The connection test writes, rather than lists, because writing is what backups need and a key allowed only to write is the safe choice; it overwrites the same small object each time.
- The connection test uses the saved settings, so the screen saves before it tests.
- The upload job reads the settings when it runs, so a fixed setting helps the retries. If a later backup prunes the archive before a retry, the job fails as in criterion 4.
- Part 2: `.gitignore` ignored every folder named `backups/`, which hid the `/admin/backups` route; it now ignores only `/backups/` at the repository root, where local backup data would go.
