# Heading styles

Requirements: P0-17, P0-18
Issue: #97

## The job

Contributors give section, card and dialog headings the design system's `title-2` and `title-3` styles, so every heading has a design-system size and weight instead of the browser's default.

## Who uses it

Contributors and scheduled Claude Code runs. Administrators, officers and members see the headings on the admin, officer history, passkeys and sign-in screens and in confirmation dialogs.

## Acceptance criteria

1. `docs/design/system/components/bundle.css` defines `.ma-title-2` with the `title-2` style from `tokens.json` (1.5rem, 2rem line height, weight 600) and `.ma-title-3` with the `title-3` style (1.25rem, 1.75rem line height, weight 600), next to `.ma-title-1`.
2. A unit test fails when the font size, line height or weight of `.ma-title-1`, `.ma-title-2` or `.ma-title-3` differs from the matching style in `tokens.json`.
3. A unit test fails when a `ma-*` class named in a `.ts` or `.tsx` file under `src/` is not defined in `bundle.css` or `src/ui/components.css`.
4. Every section `h2` (admin modules, release notes, email settings, backups, data export, move position, officer history, passkeys and the component gallery) uses `ma-title-2`, and the screens pass the end-to-end axe checks in phone and desktop, light and dark.
5. An end-to-end test checks that the section heading on the admin settings page renders at 24px with a 32px line height and weight 600.

## Screens and states

No new screens. The headings on the screens listed in criterion 4, the confirmation dialog title and the club name on the sign-in page change from the browser default to the design-system style.

## Settings

None.

## Out of scope

- A `display` class: no screen uses it yet.
- Type tokens as CSS custom properties: the type scale stays in `tokens.json` and the classes, as for `title-1`.

## Open questions

None.

## Assumptions

- `.ma-title-3` is defined in the same change: the confirmation dialog title and the sign-in club name already use it, and the test from criterion 3 would fail without it.
- Both classes set `margin: 0`, like `.ma-title-1`; every screen that uses them already sets its headings' margin to 0 and spaces them with gaps, so nothing moves.
- `tokens.json` already has the `title-2` and `title-3` styles and `pnpm tokens` doesn't emit type styles, so `src/ui/tokens.css` doesn't change.
- The dashboard's empty-state `h2` keeps `ma-card-title`: it titles a card, which the README gives the `title-3` size, so it isn't a section heading.
- The component gallery's own copy of the `title-2` values (`gallery.module.css` `.heading`) is replaced by `ma-title-2`, so the size has one source.
- Class names ending in `-` in source, such as `` `ma-badge-${tone}` ``, are prefixes completed at run time, and the test skips them.
