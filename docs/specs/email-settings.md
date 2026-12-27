# Email settings screen

Requirements: P0-13
Issue: #27

## The job

An administrator chooses the club's email transport (SMTP relay or Brevo), enters its settings in the browser and sends a test email, so sign-in codes and other system email work without editing files ([0005](../adr/0005-email.md), [0003](../adr/0003-configuration.md)).

## Who uses it

Administrators (anyone with `admin.settings`).

## Acceptance criteria

1. `/admin/email` shows the transport choice. With SMTP relay it shows the from name and address, server, port, "TLS from the start", username and password; with Brevo the from name and address and the API key; with "Not set up" no other fields. Switching the choice changes the fields without a reload.
2. The password and API key are write-only: the page never contains their values, only whether one is saved. Leaving the field blank keeps the saved value.
3. Saving checks the fields: SMTP needs a server, a port from 1 to 65535 and a from address; Brevo needs a from address and an API key (typed or already saved). Each invalid field says how to fix it, and nothing is saved.
4. "Send test email" sends the `email.test` sample through the saved settings, right away, to the signed-in administrator's address, and shows either who it went to or the provider's answer with a fix for that transport. With no transport it says to set one up first.
5. After an administrator saves SMTP settings in the browser, a sign-in code arrives through that SMTP server (end-to-end, against the local mail capture server).
6. Each changed setting is recorded in the audit log with the administrator as actor; the password and API key entries hold no values. Unchanged settings write nothing.
7. Without `admin.settings` the page answers 404, there is no menu item, and the save and test actions refuse and change nothing.
8. The screen passes axe with the WCAG 2.2 AA tags on phone and desktop in light and dark themes; screenshots are saved for each.

## Screens and states

`/admin/email`, in the Officers group of the menu as "Email".

- **Empty:** transport "Not set up"; a line says system email, including sign-in codes, won't be sent until a transport is set up.
- **Loading:** the save and test buttons show "Saving…" and "Sending…" while the server answers.
- **Error:** field errors under each invalid field and a danger alert; a failed test shows the provider's answer and the fix.
- **Success:** "Email settings saved." alert; "Test email sent to …" alert. Each result takes focus so screen readers read it.

## Settings

The settings from [email-transports.md](email-transports.md); no new ones.

## Out of scope

Google Groups and groups.io transports, list settings, delivery tracking, testing unsaved values.

## Assumptions

- The whole screen needs `admin.settings` (not just `admin.access`), because a test sends email and the transport secrets belong to the people who can change them.
- The test uses the saved settings, not the values in the form, so what it proves is what sign-in codes will use. The page says to save first.
- The test is sent right away (`sendEmailNow`), not through the job queue, so the provider's answer can be shown on the page. It is not an audited change.
- Switching to "Not set up" saves only the transport and keeps the other values, so switching back restores them.
- A blank SMTP password with a username keeps the saved password; to send without authentication, clear the username.
- The work comes in two pull requests to stay near 400 changed lines: first the server side (`src/lib/email/settings.ts` and its tests), then the screen, the menu item and the end-to-end test. Only the second closes the issue.
- The messages live under `emailSettings` in `messages/en-US.json`, and the menu label under `nav.email`.
