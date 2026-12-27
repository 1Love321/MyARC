# Passkeys

Requirements: P0-07
Issue: #20

## The job

A signed-in person adds a passkey and next time signs in with their device's screen lock, fingerprint or face instead of waiting for an emailed code ([0016](../adr/0016-sign-in.md), [0013](../adr/0013-accessibility.md)).

## Who uses it

Everyone with a sign-in identity: members, officers, the treasurer and administrators.

## Acceptance criteria

1. Better Auth's passkey plugin uses the club's `club.address` setting: the relying party ID is its host name (no port) and the only accepted origin is its origin, also when `BETTER_AUTH_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` are set. Registration asks for a discoverable passkey (`residentKey: "required"`), so a member can sign in without typing an email, and every use needs the device's screen lock, fingerprint or face (`userVerification: "required"`). A passkey request from any other origin is refused.
2. `/account/passkeys`, reached from "Passkeys" in everyone's menu, lists the signed-in person's passkeys (name and the date added, in the club's time zone), oldest first, and only theirs in their own club. Someone not signed in is sent to `/sign-in`.
3. "Add a passkey" with an optional name (up to 60 characters; without one it is named "Passkey from {date}") runs the browser's passkey prompt; on success the new passkey is listed and a "Passkey added" status shows under the button. A closed prompt says "No passkey was added", a device that already has one says so, and any other failure says "The passkey couldn't be added".
4. "Rename passkey" replaces the row with a name field, "Save name" and "Cancel"; saving shows the new name and "Name saved" in that card, and a failure shows in the form. Saving or cancelling puts focus back on the row's "Rename passkey".
5. "Remove passkey" opens a dialog that names the passkey ("Remove the passkey Sample phone?"), with focus on "Keep passkey"; "Remove passkey" deletes it, shows "Passkey removed" and moves focus to that message. Escape or "Keep passkey" closes the dialog and changes nothing; a click outside doesn't close it, and while removing nothing closes it. A failure shows its error inside the dialog.
6. `/sign-in` offers "Sign in with a passkey" on the email step. It signs in with any of the person's passkeys for this club and goes to `/`; a closed prompt or an unknown passkey shows an alert and leaves the code sign-in working.
7. The email field has `autocomplete="email webauthn"`, and where the browser supports conditional mediation the page starts a conditional passkey request, so passkeys show in the field's autofill list; after a failed press of the button the request starts again. The button shows only where the browser has WebAuthn.
8. A Playwright test with a virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator`) adds, renames and removes a passkey, and signs in with one, on phone and desktop in light and dark themes; axe (WCAG 2.2 AA) passes on the passkeys page, its dialog and the sign-in page.

## Screens and states

`/account/passkeys`, a member screen inside the signed-in shell:

- **Empty:** "Your passkeys" says "You have no passkeys yet. Add one below."
- **List:** a card per passkey with its name (or "Unnamed passkey"), "Added {date}", "Rename passkey" and, set apart in the quiet style, "Remove passkey".
- **Add:** "Add a passkey" section, an optional "Name for this passkey" field and the page's one primary button, "Add a passkey".
- **Loading:** "Loading your passkeys…" while the page reads them; the pressed button reads "Adding passkey…" or "Saving name…" and a status line next to it announces it; the dialog says "Removing passkey…".
- **Success and errors:** each next to its action, as in criteria 3 to 5.

`/sign-in` gains a secondary "Sign in with a passkey" button under "Send code", with its own error alerts.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `club.address` | From [sign-in-code](sign-in-code.md): the relying party ID and origin come from it | `http://localhost:3000` | no |
| `club.timeZone` | From the installer: the date a passkey was added is shown in it | — | no |

## Out of scope

The second-factor rule for administrators and the treasurer (#24), signing out, a full account or profile page, passkeys for more than one club per install, and showing which password manager holds a passkey (AAGUID names).

## Assumptions

- The relying party name is "MyARC" (Better Auth's `appName`); browsers show the host name, so the club's name isn't needed there and the cached Better Auth instance stays one per address.
- The page lives at `/account/passkeys` as the issue says, but its text says "Passkeys", not "account": in the glossary an account is a line in the chart of accounts.
- Changing `club.address` to another host makes existing passkeys unusable (WebAuthn ties them to the host). Members then sign in with a code and add a new passkey.
- A passkey with no name typed is saved as "Passkey from {date}" (the browser's date, medium style), so unnamed passkeys can be told apart. The name field stops at 60 characters (`maxLength`), so there is no too-long error; Better Auth itself sets no limit.
- "Passkeys" is a menu item of the core dashboard module, so everyone who signs in has it. "Passkey" is added to the glossary.
- The browser talks to Better Auth through its own client (`better-auth/client` with `@better-auth/passkey/client`, both already dependencies), which uses SimpleWebAuthn in the browser.
- Destructive actions need a confirming dialog, and `src/ui` had none, so this adds `ConfirmDialog` (React Aria `Modal` and `Dialog` with `role="alertdialog"`): focus starts on the safe button, the body is its description, it has busy text and an error slot, it closes only by a choice or Escape, and it scrolls when enlarged text makes it taller than the screen. The components gallery shows it with a sample action that takes a moment and fails.
- User verification is required, not preferred: a passkey then counts as a strong factor for the second-factor rule (#24). A security key with no PIN set can't be added.
- The autofill (conditional) request starts once, when the sign-in page loads. If it fails or is replaced by the button's request, it says nothing, since the member can still use the button or a code.
- The end-to-end tests block the first autofill request when testing the button: Chromium's virtual authenticator answers a conditional request at once, with no one choosing from the list. The autofill test relies on exactly that to show passkeys reach the email field's request.
- A passkey removed on the server, a server error or a lost connection all say "Your passkey couldn't be used" and point to the code sign-in; the client can't tell them apart reliably. A closed prompt, a timeout or no usable passkey say "No passkey was used" (info tone): SimpleWebAuthn reports all three as the same browser error.
- A waiting autofill request isn't cancelled when the page is left; the next passkey request replaces it, as WebAuthn allows only one at a time.
- Signing in with a second passkey isn't tested end to end: the virtual authenticator refuses a second passkey for the same person (excludeCredentials), and the server looks a passkey up by its credential ID, not by order.
- The work is split into three pull requests: part 1 is the server side and the confirm dialog (criterion 1, unit tests), part 2 the passkeys page and its end-to-end test (criteria 2 to 5, 8 for that page), part 3 sign-in with a passkey and its end-to-end test (criteria 6 to 8).
