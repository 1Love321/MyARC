# UI components, part 2: AppShell and DataTable

Requirements: P0-17, P0-18
Issue: #8

## The job

Contributors wrap every signed-in screen in one accessible shell and show records in one accessible table, so members always know where they are and every list works with a keyboard, a screen reader and a phone.

## Who uses it

Contributors and scheduled Claude Code runs. Members, officers and administrators see the shell on every signed-in screen and the table on every list.

## Acceptance criteria

1. `AppShell` renders, in document order, a "Skip to main content" link, `header`, `nav`, `main` and `footer`. The skip link is the first focusable element; activating it moves focus to `main`.
2. Below 64em the sidebar is hidden and a menu button opens it as a modal drawer over `scrim`. Escape, the close button and a tap on the scrim each close it, and focus returns to the menu button.
3. Navigation items come from a `nav` prop (label, link, icon, optional group); the item whose link matches `current` has `aria-current="page"` and no other item does.
4. `DataTable` header cells use `small` text (0.875rem). A sortable column's header holds a button; the header cell has `aria-sort` (`ascending`, `descending` or `none`); the first press sorts ascending and the next press reverses.
5. At 320px the table scrolls inside its own focusable, labelled container with its first column fixed, and the page itself does not scroll sideways.
6. On the shell preview page (`/components/shell`), axe finds no WCAG 2.2 AA violations at 320px, phone and desktop widths, in light and dark themes, with the drawer closed and open; at 200% zoom (a viewport half the desktop width and height) there is no page-level horizontal scroll.

## Delivery

Two pull requests: the first adds `DataTable` (criteria 4 and 5, shown in a new section of `/components`), the second adds `AppShell` and its preview page (criteria 1 to 3 and 6) and closes the issue.

## Screens and states

`/components` shows the sortable members table, and `/components/shell` previews the shell with sample navigation around the same table, of sample data (callsigns N0CALL and its suffixes). `DataTable` takes an `empty` sentence it shows in place of an empty grid. Loading, error and success states belong to the screens that use the table, not the component.

## Settings

None. The club name and logo come from the club's branding settings in a later issue; the preview passes sample values.

## Out of scope

The account menu, search and help in the top bar, the club logo upload, permission and module filtering of the navigation (the consumer passes the filtered list), row selection, row actions, pagination and the phone card layout (`MemberCard`).

## Assumptions

- `DataTable` is a native `<table>` with a React Aria `Button` in each sortable header, not React Aria's `Table`: the issue asks for sortable columns as buttons, and React Aria's grid makes the header cell itself the control and puts screen readers in grid mode, which helps only once rows are selectable. Row selection, which needs the grid, can switch to React Aria's `Table` later without changing the props.
- 200% zoom is tested as a 640 × 360 viewport, which is how a 1280 × 720 window lays out at 200%; Playwright cannot set the browser's zoom.
- The sort button is `control-height-compact` (36px) tall, the size the design system allows inside dense tables; it is above WCAG 2.2's 24px minimum.
- The top bar shows the callsign as text; the account menu comes with sign-in.
- The footer shows "Powered by MyARC" with the inline mark, like the AppShell preview, plus whatever the consumer passes (the contact link, privacy and version come with club settings).
- The drawer closes when a link in it is followed. The drawer dialog is named "Menu" and the navigation inside it "Main navigation"; each nav group is a list labelled by its heading.
- The menu button keeps its word ("Open menu"): an icon-only button needs a tooltip, which comes with the overlay components.
- The shell's own words (skip link, menu, close, navigation name, powered by) live in `messages/en-US.json` under `shell`.
