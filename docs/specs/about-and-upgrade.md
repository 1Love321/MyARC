# About page and upgrade test

Requirements: P0-15
Issue: #31

## The job

An administrator sees which version of MyARC the club runs and what changed in each release, and the project proves that upgrading keeps a club's data.

## Who uses it

Anyone with the `admin.access` permission (administrators and treasurers by default) reads the About page. The administrator who upgrades the server follows the upgrade guide.

## Acceptance criteria

1. Given a person with `admin.access`, when they open `/admin/about`, then the page shows the heading "About MyARC", the running version from `getVersion()`, and every release from `getReleaseNotes()` newest first: its version as a second-level heading ("Coming in the next release" for the unreleased section) with its release date, when it has one, on a line below, each section (Added, Changed, Fixed…) as a third-level heading, and its items as a list. Text in backticks shows as code.
2. Given a person without `admin.access`, when they open `/admin/about`, then the answer is 404; signed out, they are sent to the sign-in page.
3. The menu shows "About MyARC" in the Officers group only to people with `admin.access`.
4. Given `CHANGELOG.md` has no releases, the page shows the version and says there are no release notes yet. Given it can't be read, the page shows the version and an error that the release notes couldn't be read.
5. The About page passes axe with the WCAG 2.2 AA tags in light and dark themes on phone and desktop.
6. `src/db/upgrade.test.ts`, which CI's unit test job runs, creates an empty database, migrates it to an earlier schema with a fixture migration set (the first release's migrations), loads sample data, applies the next release's migrations, loads more sample data, then applies the current migrations, and checks that every row loaded is still there with the same values, that the audit log's hash chain still verifies, and that no migration is pending.
7. `docs/operations/upgrade.md` explains upgrading with `docker compose pull && docker compose up -d`, what happens to migrations, and what to do when an upgrade fails.

## Screens and states

`/admin/about`: one column within the measure.

- Success: version, then the release notes.
- Empty: no releases in `CHANGELOG.md`: an info message.
- Error: `CHANGELOG.md` can't be read: a danger alert; the version still shows.
- Loading: none. Like `/admin`, the page has no `loading.tsx`, because a streamed page sends its status first and couldn't answer 404 to people without access. The page reads one file and one permission, so it renders at once.

## Settings

None.

## Out of scope

- Checking for newer releases online.
- A Docker-level upgrade from a published image to a newer one: no image has been published yet (#10). Once two releases are published, the CI `docker` job can pull the older one, fill it and switch to the newer one.

## Assumptions

- The page is at `/admin/about` under the existing `admin.access` permission; no new permission.
- No release is tagged yet, so the test's releases are the migrations as they were merged: release one is `0000`–`0003` (clubs, audit log, settings), release two adds `0004`–`0005` (sign-in, roles), and the current release adds the rest. The fixture migration sets are those files copied from `drizzle/` with a shortened journal, so they are exactly what an earlier image shipped. When releases are tagged, the cut-off tags in the test move to them.
- The sample data is written with plain SQL, since the Drizzle schema in code describes the current tables, not the earlier ones.
- "Intact" means: for each table that existed before an upgrade, every row, read with the columns it had then, is unchanged afterwards.
- Release notes render backticked text as code and keep other Markdown as plain text; the changelog uses no links or emphasis.
