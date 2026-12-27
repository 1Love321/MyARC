# Strong sign-in settings screen

Requirements: P0-07, P0-04
Issue: #113

## The job

An administrator chooses which roles and positions need strong sign-in (a passkey or an authenticator app), picking from the club's own roles and positions, so the `auth.strongSignIn` setting from [strong-sign-in.md](strong-sign-in.md) is changed in the admin area and not in the database ([0003](../adr/0003-configuration.md), [0016](../adr/0016-sign-in.md)).

## Who uses it

Administrators (anyone with `admin.settings`).

## Acceptance criteria

1. `/admin/strong-sign-in` shows the club's roles and positions as checkboxes, each checked when `auth.strongSignIn` names it (positions compared without case). Role names come from the role's own name, or the built-in role's translated name, or its key.
2. The Administrator role is always in the list: the screen shows it as always needing strong sign-in, with no checkbox. Saving a value without `administrator` is refused with `StrongSignInSettingsError("administrator")`, and nothing changes.
3. Saving writes the checked role keys and position names to `auth.strongSignIn`. A choice that is neither one of the club's roles or positions nor already in the saved value is refused (`"unknown"`), and nothing changes. A saved name that is no longer a role or position of the club is still shown, marked "no longer in this club", so it can be unchecked.
4. The change is recorded in the audit log (`setting.update` on `auth.strongSignIn`) with the administrator as actor. Saving the same choices again writes nothing.
5. Without `admin.settings` the page answers 404, there is no menu item, and the save action refuses (`"forbidden"`) and changes nothing.
6. After saving, the page says "Strong sign-in settings saved." (or "Nothing changed, so nothing was saved." when the choice was the same) and that result takes focus; a refused save shows a danger alert saying why. The next sign-in of a person with a newly checked position is sent to sign-in security (the existing `needsStrongSignIn` reads the setting).
7. The form works with the keyboard alone (Tab to each checkbox, Space to toggle, Enter or Space on "Save strong sign-in settings"). The screen passes axe with the WCAG 2.2 AA tags on phone and desktop in light and dark themes; screenshots are saved for each.

## Screens and states

`/admin/strong-sign-in`, in the Officers group of the menu as "Strong sign-in".

- **Empty:** a club with no positions of its own (saved names it no longer has don't count) shows "Your club has no positions yet." under Positions, with a link to Positions.
- **Loading:** the page is rendered on the server; the save button submits a plain form and the page reloads with the result.
- **Error:** a danger alert above the save button: administrators can't be removed, a choice no longer exists, the permission was lost, or a general failure with "Try again".
- **Success:** "Strong sign-in settings saved." alert, focused; an unchanged save says "Nothing changed, so nothing was saved." instead.

## Settings

`auth.strongSignIn` from [strong-sign-in.md](strong-sign-in.md); no new ones.

## Out of scope

Creating or renaming roles and positions, changing who holds them, and a per-person exception.

## Assumptions

- The whole screen needs `admin.settings`, like the email and backup storage screens, because it changes who must use strong sign-in.
- Administrator is shown as a fixed line, not a disabled checkbox, so nobody can try to uncheck it; the form always sends it, and the server still refuses a value without it.
- Saved names the club no longer has (such as the default "Treasurer" position in a club that named it differently) stay in the list, marked, so the administrator can see and remove them; they are kept when left checked.
- The form is a server action that reloads the page (`?saved=1` or `?error=<reason>`), like the module switches on `/admin`; the result is focused and dropped from the address by `SaveResult`.
- The save button has no busy label: the form reloads the page, like the module switches, and no admin form has one yet (a shared submit button in `src/ui` would fix them all, outside this issue).
- The messages live under `strongSignInSettings` in `messages/en-US.json`, and the menu label under `nav.strongSignIn`.
