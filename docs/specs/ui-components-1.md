# UI components, part 1

Requirements: P0-17, P0-18
Issue: #7

## The job

Contributors build every screen from accessible components in `src/ui`, so each screen meets WCAG 2.2 AA without extra work.

## Who uses it

Contributors and scheduled Claude Code runs. Members, officers and administrators see the components on every screen.

## Acceptance criteria

1. `Button`, `TextField`, `Checkbox`, `Alert` and `StatusBadge` are exported from `src/ui`, follow their READMEs in `docs/design/system/components/`, and are built on React Aria Components where the README says so.
2. Their styles are the `ma-` classes of `docs/design/system/components/bundle.css` (imported by the root layout) plus `src/ui/components.css`, which uses only tokens; a unit test fails on a hex or functional color, a color keyword in a color property, or a font family, in `src/ui/components.css`.
3. `StatusBadge` always renders an icon and its word, for each of its tones (success, warning, danger, info).
4. `TextField` renders its label before the input and, when invalid, an error under the input with an icon, tied to the input by `aria-describedby`, and the input has `aria-invalid="true"`.
5. On the components page (`/components`), in light and dark themes: a keyboard user can press each working button with Enter and Space, toggle the checkbox with Space, and submit the form with an empty callsign to see the error; an unavailable button stays focusable and ignores both keys; axe finds no WCAG 2.2 AA violations on the page as loaded, in the error state and in the success state.
6. Every button, the text field and the checkbox row are at least `control-height` (44px) tall, and the focused control shows a 3px solid outline.

## Screens and states

`/components` shows each component and its variants. It has no loading or empty state; its error state is the callsign error (and an always-invalid email field), its success state the "Profile saved" message in a status region that stays mounted.

## Settings

None.

## Out of scope

Icon-only buttons (they need a tooltip, which comes with the overlay components), switches, checkbox groups, and the other components in the design system (issue #8 and later).

## Assumptions

- React Aria Components and lucide-react are recorded in [ADR 0021](../adr/0021-ui-libraries.md).
- `StatusBadge` offers only the four status tones, since the issue says it always shows an icon; the brand and neutral badges in the README have no icon and are labels, not statuses, so they are left for a later `Badge`.
- `Alert` uses `role="status"` for info and success and `role="alert"` for warning and danger.
- `Button` takes `isUnavailable` instead of `isDisabled`: it sets `aria-disabled="true"`, stays focusable and ignores presses, as the README asks.
- React Aria's checkbox hides the native input, so `src/ui/components.css` draws the box on a `span` with React Aria's `data-selected` and `data-focus-visible` states; it is `icon-lg` (24px) as the README says.
- Border and outline widths stay in px as in `bundle.css`; every other size is a token.
- `/components` is a public page with sample text only, so contributors and the end-to-end tests can see the components in the built app.
- `src/ui/components.css` adds `.ma-btn-danger:hover`, because `bundle.css` lets `.ma-btn:hover` replace the danger fill and the text then fails contrast; the design system should take the same fix.
- The page leaves out the danger button, since it belongs only inside a dialog, which comes later.
- The page shows the four alert tones together, as a showcase; real screens keep to one alert per area.
- Section headings on the page use the `title-2` size from `tokens.json` written in, since `tokens.css` has no type variables yet.
- The skip link and the header, nav and footer landmarks come with the app shell, not this issue.
