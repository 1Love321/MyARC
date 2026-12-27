# Installer screens: first-run wizard

Requirements: P0-03, P0-17, P0-18
Issue: #18

## The job

The volunteer who installs MyARC creates the club and its first administrator in the browser alone, one short step at a time, and lands on the club's home page.

## Who uses it

The volunteer who installs MyARC, before anyone can sign in.

## Acceptance criteria

1. `Select` is exported from `src/ui`, built on React Aria Components' `Select`, follows `docs/design/system/components/Select/README.md`, and renders its label before the button and, when invalid, an error with an icon under it; its button is at least `control-height` (44px) tall and shows the 3px focus ring. With a `name` it submits its value with a form.
2. On `/components`, a keyboard user can open the select with Enter or Space, choose an option with the arrow keys and Enter, and see it shown on the button; axe finds no WCAG 2.2 AA violations with the select closed and open, in light and dark themes.
3. While the install has no club, any page (not the app's own files under `/_next`, `/icons` or `favicon.ico`, nor `/api`) redirects to `/install`. Once it has one, opening `/install` redirects to `/sign-in`; the wizard's server actions still answer, with "already installed".
4. `/install` is a Wizard page (`docs/design/system/brand/3-layout.md`) with five steps in order: Club (club name, legal form), Location and time zone (state, time zone), Fiscal year (the month it starts), First administrator (name, email address) and Check your answers. A progress indicator says "Step N of 5" and names the step, and the current step in the step list has `aria-current="step"`.
5. Back and Continue are in the same place on every step: Continue (on the last step, "Create club") is the primary button, Back sits after it and is absent on the first step.
6. Continue checks the step's answers with the installer's own validation (`validateInstall` in `src/lib/install`). With errors, the step stays, a "There is a problem" summary at the top lists each error as a link that moves focus to its field, focus moves to the summary, and each message also shows under its field, tied to it by `aria-describedby`; text fields also get `aria-invalid="true"` (a select's button may not carry it).
7. Check your answers lists every answer with a "Change" button that goes back to its step. "Create club" calls `installClub`; if the installer reports errors, the wizard returns to the first step with an error and shows them as in 6; if the install already has a club, it says so and links to sign-in.
8. A Playwright test completes the wizard with sample data (club "Sample Amateur Radio Club", callsign N0CALL in the administrator's email address) and lands on the home page (the dashboard to be, #21). axe finds no WCAG 2.2 AA violations on every step and in the error state, in light and dark themes, and the test saves phone and desktop screenshots of each step.
9. The whole wizard can be completed with the keyboard alone.

## Screens and states

- **Each step:** the MyARC lockup, the step list, "Step N of 5" above the step's heading, the step's fields, then Continue and Back.
- **Error:** the summary at the top and the message under each field.
- **Loading:** while "Create club" runs, the button says "Creating club…" and the form has `aria-busy="true"`.
- **Success:** the browser goes to the home page; since #103 the new administrator arrives signed in, on the dashboard ([install-sign-in.md](install-sign-in.md)).
- **Already installed:** an alert with a link to sign-in.
- **Empty:** not applicable; every step starts with empty fields (fiscal year starts in January, as the glossary says).

## Settings

None new. The wizard stores the installer's club settings through `installClub` (#17).

## Out of scope

Logo and colors (the branding screen, #26), call sign, the sign-in screen (#19), the dashboard (#21), signing the administrator in (added by #103, [install-sign-in.md](install-sign-in.md)).

## Assumptions

- The work is two pull requests: the `Select` component (criteria 1 and 2), then the redirects and the wizard (3 to 9).
- The wizard doesn't use `AppShell`: the layout says the shell is for signed-in screens, and before install there is no club name, navigation or callsign. It shows the MyARC lockup in a header, as `brand/1-logo.md` says for the setup wizard, with `header`, `main` and the skip link.
- The redirect is a Next.js proxy (`src/proxy.ts`, Node.js runtime) that asks `installState()` until the install has its club, then remembers it.
- After install, `/install` redirects to `/sign-in`, which comes with #19; until then that page is not found. The wizard itself goes to `/`, the home page, which becomes the dashboard in #21.
- Time zones are the US ones (Eastern, Central, Mountain, Mountain without daylight saving time (Arizona), Pacific, Alaska, Hawaii-Aleutian, Hawaii), since the installer takes a US state; other IANA zones can be set in the admin area later.
- Logo and colors are optional for the installer and left to the branding screen (#26), so the wizard has the five steps the issue lists.
- Validation is the installer's own: `validateInstall` runs the installer's schema and returns field errors without writing anything, so the wizard and `install` can't disagree. The wizard keeps only the current step's errors on Continue.
- The end-to-end tests run against their own database, `myarc_e2e`, dropped, created and migrated before the server starts, so they always start from a fresh install. The wizard tests run first (phone walks every step, then desktop completes the install); the other tests run after.
- Below 640px the step list is hidden and "Step N of 5" with the step's heading stands for it, so the step list doesn't push the fields off a phone's screen.
- Locally, stop any server on port 3100 before `pnpm e2e`: Playwright reuses a running server and then skips the database reset. The wizard projects don't retry, since a retry can't undo an install.
- Error messages come from the message file by field and code; lists and per-field text are read with `useMessages()`, since the message-key check accepts only literal `t()` keys.
- The screens say "Legal form" for the installer's entity type; the glossary now defines it.
- Back and Continue sit in a bar fixed to the bottom of the screen in two equal columns, so they keep their places on every step. After a "Change", Continue returns straight to Check your answers.
- The error summary is an `Alert` (`role="alert"`) that also takes focus, as the layout's Feedback rules ask; some screen readers may read it twice.
- This pull request is about 680 changed lines, over the 400-line guide: about 330 are code and styles, the rest tests and message text (51 state names). Splitting the redirect from the wizard would leave a redirect to a missing page in between.
