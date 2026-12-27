# Modules, admin area and dashboard

Requirements: P0-05
Issue: #21

## The job

An administrator switches feature areas (modules) on or off for the club, and a switched-off module vanishes from menus, permissions and notifications for everyone.

## Who uses it

Administrators (the switches), every signed-in person (menus and the dashboard), and contributors writing later modules (they declare a module and its menu items, permissions and notification types).

## Acceptance criteria

Part 1 (registry and switches, no screens):

1. A module registry in `src/lib/modules/registry.ts` declares each module with `defineModule`: its key, whether it is a core module that can't be switched off, whether it is on by default, its menu items, its permissions and its notification types. The permission catalog in `src/lib/permissions/catalog.ts` is built from the registry, so a permission always belongs to exactly one module.
2. The club setting `club.modules` stores which modules are on or off, as `{ <module key>: true | false }`. A module the setting doesn't name uses its default. Core modules are always on, whatever the setting says.
3. `setModuleEnabled(tx, actor, key, on)` changes the setting in the caller's `withClub` transaction and writes a `setting.update` audit entry with the before and after values. It rejects an unknown module or a core module with `ModuleError`.
4. When a module is off, `can()` returns false for every permission it declares, for every person and role, even when a role grants that permission. Turning it back on restores the earlier answers.
5. `menuFor(tx, personId)` returns the menu items of modules that are on, and only those whose permission the person has; an item without a permission is shown to everyone.
6. `notificationEnabled(tx, type)` is false for a notification type whose module is off, and throws for a type no module declares. The notifications feature (later phases) calls it before sending.
7. A test registers a sample Inventory module with `registerModule` and proves that, when it is off, its menu item, its permissions and its notification type are gone for an administrator and for a member, and that turning it on brings them back.

Part 2 (screens):

8. The dashboard at `/` (Dashboard page type) is inside AppShell with the person's menu, and shows an empty state.
9. The admin area at `/admin` lists the modules with a switch each. Only people with `admin.settings` can change a switch; people with `admin.access` only see the switches read-only; others get a not-found page. Each change is audited (criterion 3).
10. Playwright with axe (WCAG 2.2 AA) passes on both screens in the phone and desktop projects, light and dark; screenshots are saved in `screenshots/`.
11. Adding an admin settings page (such as the backup storage screen in #30) means adding one menu item to the admin module in `src/lib/modules/registry.ts`, its label to `SignedInShell.tsx` and `messages/en-US.json`, and one route under `src/app/(signed-in)/admin/` that renders `SignedInShell` and checks its permission.
12. Anyone signed out who opens `/` or `/admin` is sent to the sign-in page.

## Screens and states

Part 2: dashboard (empty state), admin modules page (list of switches; saving, saved and error states). No screens in part 1.

## Settings

- `club.modules`: `Record<string, boolean>`, default `{}` (every module at its own default).

## Out of scope

- The notifications feature itself; part 1 only gives it the check.
- Menu items for membership, finance and directory: their screens come in later phases, so their modules declare no menu items yet.
- Switching individual permissions or menu items; the switch is per module.

## Assumptions

- The issue's "`club_module` setting" is one setting, `club.modules`, holding every module's state, so the existing settings store, its validation and its audit entries do the work and no new table is needed.
- Phase 0's modules are the four permission areas that exist: `admin` (core, can't be switched off, so nobody can lock themselves out of the admin area), `membership`, `finance` and `directory`, all on by default.
- `registerModule` adds a module at run time and returns a function that removes it, like `registerSubjectSource`; tests use it for Inventory. Its permissions count as known permissions while it is registered.
- A permission or notification type key starts with its module key (`inventory.view`, `inventory.lowStock`); `defineModule` rejects one that doesn't.
- The settings store gains `readSetting(tx, …)` and `writeSetting(tx, …)` so a switch change, its permission check and its audit entry share one transaction; `getSetting` and `setSetting` keep working as before.
- Menu item labels are message keys; the page translates them.
- Part 2: the switches are checkboxes ("Modules that are on") with one "Save modules" button, because `src/ui` has a Checkbox and no switch component; a form with one primary action also follows the Form page type.
- Part 2: a new core module, `dashboard`, owns the Dashboard menu item, so every signed-in person sees it.
- Part 2: until people have callsigns (Phase 1), the top bar shows the person's name in plain text: AppShell gains an optional `accountName`, shown when there is no `callsign`, so a name is never set in the all-caps callsign face.
- Part 2: someone without `admin.access` gets a not-found page at `/admin`, so the page doesn't reveal itself; someone with `admin.access` but not `admin.settings` sees the modules with On or Off badges.
- Part 2: after a save the page reloads at `/admin?saved=1`, `?error=forbidden` (the person lost `admin.settings`) or `?error=1` (any other failure), and shows the alert under the Save button, focused so screen readers read it; the address then drops the query so a reload doesn't repeat it. A failed save changes nothing, because all switches are saved in one transaction.
- Part 2: switching a module off isn't confirmed in a dialog: nothing is deleted and switching it back on restores it, which the page says, and `src/ui` has no dialog yet.
- Part 2: the nav item and page title say "Settings" (the name docs/design/system/brand/3-layout.md uses); the route stays `/admin`.
- Part 2: the dashboard's empty state links people with `admin.access` to the module switches as a first step.
- Part 2: the home page test moved to the sign-in page, because `/` now needs a signed-in person; the language and description checks moved with it. The "MyARC" logo heading and the "Nothing to do here yet" line on `/` are gone.
- Part 2: the dashboard has a loading state (`(dashboard)/loading.tsx`). `/admin` has none: a loading boundary streams the page, which sends a 200 status before the page can answer not found.
