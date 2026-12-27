# Officer history page

Requirements: P0-09
Issue: #23

## The job

Let anyone in the club see who has held each position and when, so past officers are on record.

## Who uses it

Every signed-in person: members, officers and administrators.

## Acceptance criteria

1. Given positions with past and current terms, when a signed-in person opens `/officers/history`, then the page shows one section per position, headed by the position's name, in name order, each with a table of every holder and the term's start and end dates.
2. Within a position, terms are listed newest first. A term that covers today (start on or before today, end after today or none, as `can` counts holders) shows a "Current" status badge (icon and word) after its end date, if any; a term that starts after today shows an "Upcoming" badge. "Today" is the database's `current_date`.
3. Dates are shown in the club's date format: the design system's date format in the club's locale ("Jan 1, 2025", `dateStyle: "medium"`), as a calendar date, so the day never shifts with a time zone. `formatCalendarDate` in `src/lib/format.ts` does this and rejects anything that is not a real `YYYY-MM-DD` date.
4. Given a club with no position terms, the page shows an empty state: a sentence saying no position has had a holder yet, and that holders show here once an administrator fills a position.
5. At 320px wide the page has no horizontal page scroll; the three columns fit, and wider content scrolls inside each table's own focusable, named region.
6. Every signed-in person sees an "Officer history" menu item; signed-out visitors are sent to the sign-in page.
7. The page passes axe with the WCAG 2.2 AA tags in light and dark themes on phone and desktop, and the end-to-end test saves screenshots of it.

## Screens and states

- **Officer history** (`/officers/history`), a List page: title, then a section per position with a `DataTable` (Holder, Start date, End date).
- **Empty:** a card-free sentence under the title (criterion 4).
- **Loading:** none of its own, like the admin page: the page renders on the server in one response.
- **Error:** `error.tsx` beside the page says the history couldn't be loaded and what to do, with a "Try again" button. There is no form, so there is no success state.

## Settings

None. Dates use the app's locale, which is the club's locale until a club locale setting exists.

## Out of scope

- Adding, moving or ending terms (the positions screen, #22).
- Officer flags from the bylaws: every position is listed, not only officer positions.
- Filtering, sorting or exporting the history.

## Assumptions

- Officer history is club information every signed-in person may see, so the page and its menu item need no permission. The menu item belongs to the core admin module, which owns `admin.positions`, and sits outside the Officers group because members see it too.
- "The club's date format" is the design system's ("Jan 15, 2027", docs/design/system/README.md) in the club's locale; there is no club locale setting yet, so it is `en-US`. Term dates are calendar dates, formatted in UTC so they never shift a day.
- The error page shows without the shell, since the shell reads the database too.
- Newest term first within a position, so the current holder is at the top.
- The empty state is checked by a unit test of the page's view; the end-to-end test shares one club with other tests and can't guarantee it has no terms.
- The holder is shown by name; callsigns come with the member record.
