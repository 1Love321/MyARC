# Message files and translation-ready text

Requirements: P0-19
Issue: #6

## The job

Contributors put every piece of interface text in a message file, US English first, so the app can be translated later without touching components.

## Who uses it

Contributors and scheduled Claude Code runs. Members see the same text as before.

## Acceptance criteria

1. `messages/en-US.json` holds every user-facing string, and next-intl is wired into the app router: `src/i18n/request.ts` loads the file and the root layout wraps pages in `NextIntlClientProvider` and sets `lang` from the locale.
2. The home page's intro text, logo alt text and the page title and description come from the message file; the end-to-end test reads the expected text from `messages/en-US.json`.
3. `pnpm lint` fails on text or a user-facing attribute (such as `alt`) written as a literal in JSX in `src/app` or `src/ui` (proved by `src/i18n/lint.test.ts`), and passes on the code as it is.
4. A unit test (`src/i18n/keys.test.ts`) fails if a key used in code is missing from `en-US.json`, or if a key is passed as a variable or template literal, or through a translator the file did not create, since it cannot check those. The type-check also fails on a missing key (an `@ts-expect-error` line in that test proves it).
5. `formatDate`, `formatTime` and `formatDateTime` in `src/lib/format.ts` require a time zone from the caller (a missing one throws rather than falling back to the server's) and show the same instant differently in different zones; an unknown zone throws. `formatMoney` takes integer cents and rejects anything else. No club value is written into these helpers.

## Screens and states

The home page only; it looks the same as before.

## Settings

None yet. The club's time zone comes from the installer (P0-03) and is passed to the format helpers.

## Out of scope

A second locale, choosing a member's locale, and moving text in `docs/` or emails into message files.

## Assumptions

- The libraries are recorded in [ADR 0020](../adr/0020-interface-text.md).
- Message keys are grouped by screen (`home.*`), with app-wide text under `app.*`.
- Dates use the long style ("March 8, 2026") and times the short style ("2:30 AM"), in `en-US` unless a locale is passed.
- `formatMoney` defaults to US dollars, since every club is a US club; a currency can be passed.
- The lint rule ignores attributes that hold code rather than text (`className`, `src`, `href`, `role`, `data-*` and similar); it checks `alt`, `title`, `aria-label`, `placeholder` and any other attribute.
- next-intl's optional extractor brings packages with install scripts; those scripts are denied in `pnpm-workspace.yaml`.
- Translators are named `t` or `tSomething`, so the key checker can find them.
