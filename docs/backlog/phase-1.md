# Phase 1 backlog

An index of the Phase 1 issues, made on December 29, 2026. **The GitHub issues are the source of truth**: labels, comments and any later edits live there, not here.

Each task is one pull request of about 400 changed lines or fewer (lockfile and generated migrations excluded), split into consecutive pull requests when it won't fit; see [.claude/worker.md](../../.claude/worker.md). The last two issues need a person.

| Issue | Task | Requirements | Depends on |
| --- | --- | --- | --- |
| [#120](https://github.com/hawkaz/MyARC/issues/120) | P1-01 Membership types: data model and term rules | P1-01 | none |
| [#121](https://github.com/hawkaz/MyARC/issues/121) | P1-01 Membership types admin screen | P1-01 | [#120](https://github.com/hawkaz/MyARC/issues/120) |
| [#122](https://github.com/hawkaz/MyARC/issues/122) | P1-02 Members, terms and households | P1-02 | [#120](https://github.com/hawkaz/MyARC/issues/120) |
| [#123](https://github.com/hawkaz/MyARC/issues/123) | P1-14 Member record: license details and ARRL status | P1-14 | [#122](https://github.com/hawkaz/MyARC/issues/122) |
| [#124](https://github.com/hawkaz/MyARC/issues/124) | P1-15 FCC license data: weekly bulk import | P1-15 | none |
| [#125](https://github.com/hawkaz/MyARC/issues/125) | P1-15 Flag changed and expired licenses | P1-15 | [#124](https://github.com/hawkaz/MyARC/issues/124), [#123](https://github.com/hawkaz/MyARC/issues/123) |
| [#126](https://github.com/hawkaz/MyARC/issues/126) | P1-03 Applications and club-defined fields | P1-03, P1-05 | [#120](https://github.com/hawkaz/MyARC/issues/120) |
| [#127](https://github.com/hawkaz/MyARC/issues/127) | P1-03 Public application form with call sign lookup | P1-03 | [#126](https://github.com/hawkaz/MyARC/issues/126), [#124](https://github.com/hawkaz/MyARC/issues/124) |
| [#128](https://github.com/hawkaz/MyARC/issues/128) | P1-04, P1-05 Approval modes and the approvals queue | P1-04, P1-05 | [#126](https://github.com/hawkaz/MyARC/issues/126), [#122](https://github.com/hawkaz/MyARC/issues/122) |
| [#129](https://github.com/hawkaz/MyARC/issues/129) | P1-20 Youth members and parental consent | P1-20 | [#127](https://github.com/hawkaz/MyARC/issues/127) |
| [#130](https://github.com/hawkaz/MyARC/issues/130) | P1-07 Payments: data model, webhooks and idempotency | P1-07, P1-09 | none |
| [#131](https://github.com/hawkaz/MyARC/issues/131) | P1-06 Payment provider settings screen | P1-06 | [#130](https://github.com/hawkaz/MyARC/issues/130) |
| [#132](https://github.com/hawkaz/MyARC/issues/132) | P1-06 Stripe adapter | P1-06, P1-07 | [#130](https://github.com/hawkaz/MyARC/issues/130) |
| [#133](https://github.com/hawkaz/MyARC/issues/133) | P1-06 Square adapter | P1-06, P1-07 | [#130](https://github.com/hawkaz/MyARC/issues/130) |
| [#134](https://github.com/hawkaz/MyARC/issues/134) | P1-06 PayPal adapter | P1-06, P1-07 | [#130](https://github.com/hawkaz/MyARC/issues/130) |
| [#135](https://github.com/hawkaz/MyARC/issues/135) | P1-06 Pay for an application or renewal | P1-06, P1-08 | [#128](https://github.com/hawkaz/MyARC/issues/128), [#132](https://github.com/hawkaz/MyARC/issues/132) |
| [#136](https://github.com/hawkaz/MyARC/issues/136) | P1-08 Record Zelle, cash and check payments | P1-08 | [#135](https://github.com/hawkaz/MyARC/issues/135) |
| [#137](https://github.com/hawkaz/MyARC/issues/137) | P1-09 Refunds and the payment list | P1-09 | [#136](https://github.com/hawkaz/MyARC/issues/136) |
| [#138](https://github.com/hawkaz/MyARC/issues/138) | P1-10 Payment notifications | P1-10 | [#137](https://github.com/hawkaz/MyARC/issues/137) |
| [#139](https://github.com/hawkaz/MyARC/issues/139) | P1-11 Renewal reminders, grace period and lapse | P1-11 | [#122](https://github.com/hawkaz/MyARC/issues/122), [#135](https://github.com/hawkaz/MyARC/issues/135) |
| [#140](https://github.com/hawkaz/MyARC/issues/140) | P1-12 One-click renewal links | P1-12 | [#139](https://github.com/hawkaz/MyARC/issues/139) |
| [#141](https://github.com/hawkaz/MyARC/issues/141) | P1-13 Members manage their own details | P1-13 | [#123](https://github.com/hawkaz/MyARC/issues/123), [#137](https://github.com/hawkaz/MyARC/issues/137) |
| [#142](https://github.com/hawkaz/MyARC/issues/142) | P1-16 Membership cards | P1-16 | [#141](https://github.com/hawkaz/MyARC/issues/141) |
| [#143](https://github.com/hawkaz/MyARC/issues/143) | P1-17, P1-18 Roster and field visibility | P1-17, P1-18 | [#123](https://github.com/hawkaz/MyARC/issues/123) |
| [#144](https://github.com/hawkaz/MyARC/issues/144) | P1-19 Roster export to CSV and PDF | P1-19 | [#143](https://github.com/hawkaz/MyARC/issues/143) |
| [#145](https://github.com/hawkaz/MyARC/issues/145) | P1-21 Import wizard: members and households | P1-21 | [#122](https://github.com/hawkaz/MyARC/issues/122) |
| [#146](https://github.com/hawkaz/MyARC/issues/146) | P1-21 Import payment history | P1-21 | [#145](https://github.com/hawkaz/MyARC/issues/145), [#130](https://github.com/hawkaz/MyARC/issues/130) |
| [#147](https://github.com/hawkaz/MyARC/issues/147) | P1-21 Ham Club Online import preset (not planned, [ADR 0026](../adr/0026-ham-club-online-import.md)) | P1-21 | [#146](https://github.com/hawkaz/MyARC/issues/146), [#37](https://github.com/hawkaz/MyARC/issues/37) |
| [#148](https://github.com/hawkaz/MyARC/issues/148) | P1-22 Membership dashboard | P1-22, P1-14 | [#123](https://github.com/hawkaz/MyARC/issues/123), [#139](https://github.com/hawkaz/MyARC/issues/139) |
| [#149](https://github.com/hawkaz/MyARC/issues/149) | P1-06 Sandbox test payments with each provider | P1-06 | [#132](https://github.com/hawkaz/MyARC/issues/132), [#133](https://github.com/hawkaz/MyARC/issues/133), [#134](https://github.com/hawkaz/MyARC/issues/134), [#135](https://github.com/hawkaz/MyARC/issues/135) |
| [#150](https://github.com/hawkaz/MyARC/issues/150) | Phase 1 exit test: a renewal season | Phase 1 exit criteria | [#145](https://github.com/hawkaz/MyARC/issues/145), [#140](https://github.com/hawkaz/MyARC/issues/140), [#148](https://github.com/hawkaz/MyARC/issues/148), [#149](https://github.com/hawkaz/MyARC/issues/149) |

Two open items affect Phase 1 ([open-items.md](../open-items.md)): the Ham Club Online export format ([#37](https://github.com/hawkaz/MyARC/issues/37)), decided in [ADR 0026](../adr/0026-ham-club-online-import.md): no preset, and PayPal's current fee for US charities ([#38](https://github.com/hawkaz/MyARC/issues/38)), decided in [ADR 0027](../adr/0027-paypal-fee-guidance.md): the payment settings screen shows no figure and links to PayPal's fee page.
