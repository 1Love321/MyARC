# Branding

Requirements: P0-06
Issue: #26

## The job

Administrators set the club's name, call sign, primary and accent colors and logo, so every screen carries the club's identity while staying at WCAG 2.2 AA.

## Who uses it

Administrators (`admin.settings` changes branding; `admin.access` opens the admin area). Members and the public see the result on every page and on the sign-in page.

## Acceptance criteria

Part 1 (uploads and the logo file):

1. `saveUpload(tx, clubId, "logo", bytes, type)` in `src/lib/uploads` writes the file under the club's `uploads.path` setting, in a folder named after the club, and returns its name; `readUpload(tx, clubId, name)` returns the bytes, or null when the file is missing, belongs to another club or the name is not one `saveUpload` makes.
2. A logo must be PNG, JPEG or WebP whose first bytes match its type, and at most 256 KB; an empty file, another type, mismatched bytes or a bigger file is refused with `UploadError` (`empty`, `type` or `tooBig`) and nothing is written.
3. The `club.logo` setting holds the file name, type and alt text, not the image; the installer saves the uploaded logo through `saveUpload`.
4. `GET /club-logo` serves the installed club's logo with its type, `X-Content-Type-Options: nosniff` and `Cache-Control: no-cache`, and answers 404 when the club has no logo; the sign-in page shows the logo from there.

Part 2 (the screen):

5. The branding form on `/admin/branding` saves the club name, call sign (trimmed, uppercased, shown in the callsign face), primary and accent colors and a logo with required alt text; a person without `admin.settings` can't save, and nothing changes.
6. When a color fails 4.5:1 for body text on the light surface, the form shows a warning with the ratio and a suggested color of the same hue that passes, and a button that applies it.
7. After saving, every page uses the new theme (`clubTheme` in the root layout) and the new name and logo; each change is recorded in the audit log.
8. Playwright with axe (WCAG 2.2 AA tags) passes on the branding screen; screenshots of the warning and success states at phone and desktop widths, in light and dark.

## Screens and states

`/admin/branding`, linked from the admin area. States: the form with current values; a contrast warning beside a failing color, with the suggested color and an "Apply" button; a field error (blank name, alt text missing, file too big or the wrong type); saved; refused (no permission). People who can open the admin area but not change settings see the values read-only.

## Settings

- `uploads.path`: the folder uploaded files are kept in, default `/var/lib/myarc/uploads` (the uploads volume in `docker-compose.yml`). Not shown in the admin area.
- `club.logo`: `{ file, type, alt }` or null.
- `club.callSign`: the club's call sign, default empty.
- `club.colors`: existing, `{ primary, secondary }`; the screen calls the secondary color "accent".

## Out of scope

Logo contrast checks, cropping or resizing the logo, SVG logos, a favicon from the logo, removing a logo without replacing it, choosing a different uploads folder in the admin area.

## Assumptions

- Upload file names are `<club id>/<kind>-<random UUID>.<ext>`, so a name can't reach outside the club's folder, and a replaced logo never serves a stale cached copy; the page asks for `/club-logo?v=<file name>`.
- The logo file is written inside the setting's transaction; if the transaction then fails, the file stays behind unused. That is harmless and rare, so there is no clean-up job.
- `uploads.path` is a per-club setting, as the issue asks, but nothing edits it yet; backups and restore still copy the uploads volume itself.
- Tests and end-to-end runs set `uploads.path` to a temporary folder, since only the container can write to `/var/lib/myarc/uploads`.
- The sign-in page keeps naming the logo image with the club's name (as #19 decided), falling back to the logo's alt text when the club has no name.
- Phase 0 is unreleased, so the `club.logo` setting changes shape with no data migration.
