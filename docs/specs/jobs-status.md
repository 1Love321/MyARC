# Background jobs status page

Requirements: P0-12 (the status page; the queue itself is in [job-queue.md](job-queue.md))
Issue: #28

## The job

An administrator sees the club's queued, running, completed and failed background jobs, reads why one failed, and retries it.

## Who uses it

Administrators. Anyone with `admin.access` sees the page; retrying needs `admin.settings`.

## Acceptance criteria

1. `/admin/jobs` lists the signed-in person's club's jobs from `listJobs`, newest first, in a table with the job (its name, or a plain name for known jobs), state as a status badge (icon and word), attempts, last error, added and finished times in the club's time zone.
2. A "State" filter with "All states", "Queued", "Waiting to retry", "Running", "Completed", "Failed" and "Cancelled" narrows the list; the choice is in the address (`?state=failed`) and stays selected. An unknown state shows all jobs.
3. A failed job shows its last error and, under it, for someone with `admin.settings`, a "Retry job" button whose accessible name also names the job and when it was added. Pressing it calls `retryJob` for the club, reloads the page with the same state filter and shows "Job queued again" as a focused status message; the job leaves the failed state.
4. If the job can no longer be retried (another club's, not failed, already retried), the page says "That job couldn't be retried" and changes nothing. Someone without `admin.settings` sees no button, and the action refuses them.
5. Someone without `admin.access` gets "not found" for `/admin/jobs` and no "Background jobs" menu item; signed-out visitors go to the sign-in page.
6. The menu shows "Background jobs" in the officers group for people with `admin.access`.
7. A Playwright test makes a job fail, sees its error, retries it, and sees it complete; axe (WCAG 2.2 AA) passes on the page in every state shown, in light and dark themes, on phone and desktop.

## Screens and states

- **Success:** the table, with the club's time zone in the description and a count line ("3 jobs are listed, newest first.").
- **Empty:** "No jobs yet. Jobs appear here when the club sends email or makes a backup." With a filter: "No jobs in this state. Choose All states to see every job."
- **Loading:** rendered on the server like `/admin`; there is no `loading.tsx` because a streamed page can't answer not found (see the dashboard's `loading.tsx`).
- **Error:** if the queue can't be read, a danger alert: "Jobs couldn't be loaded. Try again in a few minutes."
- **Retry result:** a success or danger alert at the top, focused and dropped from the address, as on `/admin`.

## Settings

None. Times use the existing `club.timeZone` setting.

## Out of scope

Paging past 100 jobs, cancelling or deleting jobs, job payloads and details, retrying more than one job at once.

## Assumptions

- The page is `/admin/jobs`, titled "Background jobs", with its own menu item in the officers group, guarded by `admin.access` like `/admin`.
- Retrying is a change to the club's data, so it needs `admin.settings`; a treasurer (who has only `admin.access`) sees the list without buttons.
- Retry is not destructive, so it has no confirmation dialog; the confirmation is the status message after the page reloads.
- State words: created is "Queued", retry is "Waiting to retry", active is "Running". Completed is a success badge, failed danger, waiting to retry warning, the rest info.
- Known job names (`email.send`, `backup.create`, `backup.upload`) get plain names ("Send email", "Make backup", "Upload backup"); any other job shows its name as stored.
- The filter is a form that submits with GET, so it works without JavaScript; it uses the design system's Select and a "Show jobs" button.
- The list is the 100 newest jobs, as `listJobs` returns them.
- The retry button sits in the "Last error" cell, not a column of its own, so it is on screen at desktop width without scrolling the table.
- The result alert keeps only the `state` field in the address (SaveResult's new `keep` option), so the filter survives a reload; other pages behave as before.
- Queued shows the info icon: StatusBadge has a clock only with the warning tone, which belongs to "Waiting to retry".
- The load error state is checked by reading the code, not by a test: making the queue unreadable in the end-to-end run would break every other test using the database.
