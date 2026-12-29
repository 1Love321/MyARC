# Payment settings screen

Requirements: P1-06, P1-07
Issue: #131

## The job

The treasurer connects the club's own payment processor accounts by entering their keys once, checks them with a test, copies each webhook address into the processor's dashboard and reads where to find each processor's current fees, so members can pay online ([0007](../adr/0007-payments.md)).

## Who uses it

Anyone with `finance.post` (the treasurer and administrator roles by default), with the finance module on.

## Design

- Each adapter in `providers` describes the keys it needs (`credentialFields`: a key name, the format a value must have and, for a setting rather than a secret, its `choices`, shown with the saved one, see [paypal-payments.md](paypal-payments.md); or `secret: false` for a key shown as it is typed, such as Square's location ID) and can test them (`testConnection`), so the screen lists every registered processor without knowing its details. Today that is Stripe, PayPal and Square. The unit-test adapter (`test`) is not registered and never appears.
- `src/lib/payments/settings.ts` reads, checks and saves the keys in the `payments.credentials` secret setting (from #130) and runs the test; saving and testing refuse anyone without `finance.post`, and the page checks it before reading. Saves of one club's keys take turns (a transaction lock), since each writes the whole setting. It never returns a saved key, only whether one is saved.
- Stripe's test asks Stripe for the account balance with the saved secret key. The webhook signing secret can't be tested this way: Stripe checks it with each webhook.
- Fee guidance comes from `src/lib/payments/fee-guidance.json`: per processor, the address of the processor's own fee page and the date the entry was written. The words come from `messages/en-US.json`. No entry gives a fee figure ([0027](../adr/0027-paypal-fee-guidance.md) for PayPal; see Assumptions for Stripe and Square). The fee a club actually pays is recorded from each payment (P1-07).
- The webhook address is the club's web address (`club.address`) followed by `/api/payments/<processor>/webhook`.

## Acceptance criteria

1. `/admin/payments` lists each registered processor with whether it is connected (every key saved) and a link to its own page, which has a field for each of its keys and its webhook address built from `club.address`.
2. A key is write-only: the page never contains a saved value, only whether one is saved. A blank field keeps the saved key; a typed value replaces it.
3. Saving checks every key against its format (Stripe: a secret or restricted key starting `sk_` or `rk_`, and a webhook signing secret starting `whsec_`) and needs every key typed or already saved. An invalid or missing key is named with how to fix it, and nothing is saved.
4. Keys are stored only in `payments.credentials`, encrypted through `src/lib/secrets`; saving one processor's keys leaves the other processors' keys as they were. A change is audited with the person as actor and no key value; an unchanged save writes nothing.
5. "Test connection" uses the saved keys and shows whether the processor accepted them, refused them (with how to fix that), couldn't be reached or answered with another error; with keys missing it says to save them first and calls nothing.
6. The fee guidance section shows one entry per processor (Stripe, Square, PayPal) from `fee-guidance.json`, each with a link to the processor's fee page and the entry's date, and no fee figure. PayPal's says PayPal offers a lower rate to US charities it has confirmed as 501(c)(3) organizations.
7. Without `finance.post`, or with the finance module off, the page answers 404, there is no menu item, and the save and test actions refuse and change nothing.
8. All interface text comes from `messages/en-US.json`; the screen uses only `src/ui` components and passes axe with the WCAG 2.2 AA tags on phone and desktop in light and dark themes, with screenshots saved for each.

## Screens and states

`/admin/payments`, in the Officers group of the menu as "Payments": the processors, each a "Set up <processor>" link with whether it is connected, and the fee notes. Each processor's webhook address, keys and connection test are on its own page, `/admin/payments/<processor>`, with a link back, so each page has one primary action (split when Square registered, #133). A processor the app doesn't have answers 404.

- **Empty:** each processor shows "Not connected" and empty key fields that say no key is saved.
- **Loading:** "Saving…" and "Testing…" on the buttons while the server answers.
- **Error:** an error summary linking to each invalid key, and the error under the field; a failed test shows the reason and the fix.
- **Success:** "Stripe keys saved. Test the connection to check that Stripe accepts them." and "Stripe accepted the keys." Each result takes focus so screen readers read it.
- A "Copy webhook address" button next to the address, with "Webhook address copied." after it.
- A warning under the webhook address when `club.address` is a local address (`localhost` or `127.0.0.1`), since a processor can't reach it. No screen changes the club's web address yet (docs/specs/install-guide.md), so the warning says to ask whoever installed MyARC.

## Settings

`payments.credentials` (secret, from #130); no new ones.

## Out of scope

- Removing a processor's keys (disconnecting); a later issue can add it with a confirmation.
- Testing the webhook signing secret, and testing unsaved values.
- The Square and PayPal adapters and their keys (#133, #134).

## Open questions

None.

## Assumptions

- The work comes in three pull requests to stay near 400 changed lines: the server side (the adapter additions, `settings.ts`, the fee data and their tests); the page, its menu item and the fee notes; then each processor's keys, webhook address and connection test. Only the third closes the issue.
- Stripe and Square entries show no figure either, only a link to the processor's fee page, following the reasoning of [0027](../adr/0027-paypal-fee-guidance.md): the provider pages (stripe.com, squareup.com, paypal.com) weren't reachable from the session that wrote this, so no figure could be checked, and a wrong one is worse than none. The links are `https://stripe.com/pricing`, `https://squareup.com/us/en/payments/our-fees` and `https://www.paypal.com/us/business/paypal-business-fees`, also unchecked from this session. The date shown is the date each entry was written.
- Adding `credentialFields` and `testConnection` to `PaymentProvider` is required, not optional, so the Square and PayPal adapters must describe their keys to be set up at all.
- Stripe's test calls `GET /v1/balance`: a restricted key needs read access to Balance to pass, and the fix text says so.
- A processor is "connected" when every key it describes is saved; whether the keys work is what the test is for.
- Key values are trimmed; a value is at most 4,096 characters, as `payments.credentials` allows.
- The screen needs `finance.post`, not `admin.settings`, because the issue puts it there: the treasurer owns the processor accounts.
- With only Stripe, its save button was the page's one primary action. The Square adapter (#133) made the split above: each processor's keys, address and test moved to `/admin/payments/<processor>`, and `/admin/payments` lists the processors with their connected status and the fee notes.
- The messages live under `paymentSettings` in `messages/en-US.json`, and the menu label under `nav.payments`.
