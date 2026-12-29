# Paying for an application

Requirements: P1-06, P1-08
Issue: #135

## The job

An applicant for a paid membership type pays on the club's own processor's hosted checkout, or reads how to pay the club by Zelle, cash or check, and a confirmed payment moves the application on, so nobody has to mark it paid by hand.

## Who uses it

Applicants (the public, through the status link from #128); the treasurer, who writes the instructions for paying by hand; the payment webhooks (#130), which confirm the payment.

## Design

- `src/lib/payments/checkout.ts` builds on the adapter interface (`PaymentProvider.createCheckout`) and the `providers` list, so every registered processor (Stripe, Square, PayPal) is offered without code here naming one.
- `checkoutProviders(tx, clubId)` lists the processors the applicant can choose: the finance module is on and every key the adapter describes is saved (the payment settings screen's "connected").
- `startApplicationCheckout(clubId, applicationId, providerName, { description })` checks that the application is `waiting_for_payment` with an amount still due (`price_cents` less `applicationPaidCents`) and that the processor is connected, then asks the processor for a hosted checkout of that amount with `purposeType = 'application'` and `purposeId` = the application's ID. The processor is called outside any database transaction. The payer comes back to the status link with `checkout=done` or `checkout=cancelled`.
- The payment itself is recorded only from the processor's verified webhook (payments-core), which already routes a paid application (approvals, criterion 7): to `waiting_for_approval`, or approved for an automatic type. When that webhook approves it, the applicant is emailed the approval as from the queue.
- No new table: a checkout that is never paid leaves nothing behind, and the processor's own ID for a paid one is on the `payment` row.

## Acceptance criteria

### Server side (part 1)

1. `checkoutProviders` returns the names of the registered processors with every key saved, in the order of `providers`; none while the finance module is off.
2. `startApplicationCheckout` calls the processor's `createCheckout` with the amount still due in cents, currency `USD`, the description given, payer empty, purpose `application` and the application's ID, and success and cancel addresses that are the application's status link with `checkout=done` and `checkout=cancelled`; it returns the processor's address.
3. It refuses (`CheckoutError`), calling no processor, for an unknown or unconnected processor (`provider`), an application that isn't the club's (`notFound`), and one not waiting for payment or with nothing due (`notDue`).
4. A verified webhook payment for the application marks it paid: a manual type moves to `waiting_for_approval`, an automatic type is approved, and the applicant is emailed (`applicationApproved`) only when the webhook approved it. A replayed webhook sends no second email.
5. The `payments.manualInstructions` setting holds the club's text on paying by Zelle, cash or check: up to 2,000 characters, empty by default.

### Status page (part 2)

6. While the application waits for payment, the status page shows the amount due and, for each connected processor, a "Pay with <processor>" button that sends the applicant to that processor's hosted checkout (the primary action when there is one processor). A processor that fails says the payment couldn't be started and to try again or pay another way.
7. The page shows the club's instructions for paying by hand when there are any (under "Other ways to pay" beside processor buttons, straight under the heading without them); with no processor connected and no instructions, it says to contact the club.
8. Back from checkout (`checkout=done`) the page says the payment was received when the application is no longer waiting for payment (and that the membership has started when the payment approved it). Otherwise it says the club is waiting for the payment processor to confirm it, offers no processor meanwhile (the club's other ways to pay stay), keeps `checkout=done` in the address and reads itself again every 5 seconds for 3 minutes, so the confirmation shows without a reload; after that it says confirmation is taking longer, not to pay again, and to contact the club if it still waits the next day. `checkout=cancelled` says nothing was charged. A pay button left busy by the browser's Back button is ready again.
9. After the join form sends an application that waits for payment, the confirmation says what it costs and has "Pay <amount>" as its primary action, a link to the status page; with no email sent, it says to bookmark that page.

### Instructions screen (part 3)

10. `/admin/payments` has a form, for people with `finance.post`, to set the instructions for paying by hand; saving is audited as a setting change.
11. All interface text comes from `messages/en-US.json`; screens use only `src/ui` components, work by keyboard alone and pass the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Status page, waiting for payment:** amount due, one button per connected processor (primary when there is one), "Other ways to pay" with the club's text. Loading: the pressed button shows it is busy. Error: an alert after a failed start. Success: the result alerts after returning.
- **Payment settings:** a text area and a Save button under the processors; the saved result as on other settings screens.

## Settings

`payments.manualInstructions`: plain text, up to 2,000 characters, default empty. Not secret.

## Out of scope

- Renewals: the renewal pages and one-click links (P1-11, P1-12) don't exist yet. `startApplicationCheckout` is the application's use of the generic `createCheckout`; renewals add their own purpose type the same way.
- Recording Zelle, cash and check payments by hand (P1-08's recording screen); this issue shows the club's instructions only. A hand-recorded payment will route through `routeApplication` as webhooks do.
- Asking the processor for a checkout's state on return; the webhook is the one source of a payment.
- Fee figures anywhere in the interface (ADRs 0007, 0027).

## Assumptions

- Three pull requests of about 400 lines each: server side, status page, instructions screen. Only the last closes the issue.
- The currency is `USD`, as payments-core's default; no club currency setting exists yet.
- The payer is left empty: an applicant isn't a person until approval.
- A processor counts as available only while the finance module is on, as the payment settings screen does.
- Starting a checkout writes nothing and isn't audited; the payment that follows is.
- The applicant is emailed after a webhook approves the application, so automatic approval by payment is announced as approval by an approver is.
- The instructions for paying by hand are shown whenever the club wrote some, not only with no processor connected, since a club that takes cards still takes checks at meetings.

## Open questions

None.
