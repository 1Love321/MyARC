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
11. Adding an admin settings page (such as the backup storage screen in #30) means adding one menu item to the admin module and one route under `src/app/(signed-in)/admin/`.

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
