# Members, terms and households

Requirements: P1-02
Issue: #122

## The job

Record who is a member, for which periods, and who shares a household membership, so the roster counts and the voter list are right.

## Who uses it

Contributors writing later features: the member record and member page (#123), approvals (#128), renewals and lapse (#139), the roster (#143) and the import wizard (#145). Through them, the membership manager and the board. No screen in this issue.

## The model

- **`membership_term`**: one term of one person on one membership type, from `start_date` to `end_date` (the expiry date, inclusive, as in `termFor`; null never expires), with a `status` and the `price_cents` it was charged. A **member** is a person with at least one term (glossary). A person can have many terms: past ones and a renewal waiting to start.
- **`household_rule`**: what a membership type allows for household members, as named kinds such as "Spouse or partner" or "Child". Each rule sets `max_members` (how many of that kind), `price_cents` (what each costs for a full term) and `votes` (whether each votes). Only a type with `household_allowed` has rules.
- **`household`**: people sharing one membership of one type (`membership_type_id`).
- **`household_member`**: a person in a household. The **primary member** has no rule (`household_rule_id` null); every other member has the rule they are covered under. Leaving sets `removed_at`; the row stays as history.
- A household member's term records the `household_rule_id` it was priced under. **A term votes** when its rule votes, or, with no rule, when its membership type votes.
- **Current** terms are those with status `active` or `grace` (the glossary's grace period keeps good standing). **Roster counts** count people with a current term; a person **votes** when any current term votes. The **voter list** is those people, by name.

## Acceptance criteria

1. A `membership_term` table has `club_id` and the club policy, and columns `person_id`, `membership_type_id`, `household_rule_id` (null unless the person is a household member), `start_date`, `end_date` (null never expires), `status` (`pending`, `active`, `grace`, `lapsed` or `cancelled`), `price_cents`, `created_at` and `updated_at`. The database rejects an unknown status, a negative price, an end before the start, a person, type or rule from another club, and a rule of another type.
2. A `household_rule` table has `club_id`, the club policy, `membership_type_id`, `name` (unique per type), `max_members` (1 to 20), `price_cents` (zero or more), `votes`, `created_at` and `updated_at`.
3. `household` (`membership_type_id`, `created_at`) and `household_member` (`household_id`, `person_id`, `household_rule_id`, `created_at`, `removed_at`) tables have `club_id` and the club policy. The database rejects a person in two households at once (two rows for one person without `removed_at`) and two current primary members in one household.
4. `createHouseholdRule(tx, actor, membershipTypeId, input)` and `updateHouseholdRule(tx, actor, id, changes)` validate their input, write `householdRule.create` and `householdRule.update` audit entries, and throw `MembershipError` naming the field on bad input, a taken name, or a type that is retired, not in the club, or doesn't allow households (checked on update too). `listHouseholdRules(tx, membershipTypeId)` returns a type's rules by name.
5. `createHousehold(tx, actor, membershipTypeId, primaryPersonId)` creates a household with its primary member; `addHouseholdMember(tx, actor, householdId, personId, ruleId)` adds a member under a rule of the household's type, refusing a type that is retired or no longer allows households, a household with no primary member, a rule that is full or of another type, and a person already in a household; `removeHouseholdMember(tx, actor, householdId, personId)` sets `removed_at`, and refuses the primary member while others remain. Each writes a `household.create`, `household.addMember` or `household.removeMember` audit entry. `getHousehold(tx, id)` returns the household and its current members.
6. `createMembershipTerm(tx, actor, { personId, membershipTypeId, joinDate, status })` works out the dates and price with `termFor` and the club's fiscal year start. A person who is a current non-primary member of a household of that type gets the household rule's price (prorated as the type is) and the rule is stored on the term. `setMembershipTermStatus(tx, actor, id, status)` allows pending → active or cancelled; active → grace, lapsed or cancelled; grace → active, lapsed or cancelled; lapsed and cancelled are final. Both are audited (`membershipTerm.create`, `membershipTerm.status`). `listMembershipTerms(tx, personId)` returns a person's terms, newest first.
7. `rosterCounts(tx)` returns `{ members, voting, nonVoting, households }` for current terms, and `voterList(tx)` returns `{ personId, name }` for voting members by name. A household of a voting primary, a voting spouse and a non-voting child gives 3 members, 2 voting, 1 non-voting and 1 household, and the voter list has the primary and the spouse.
8. Cross-club isolation: rules, households and terms from another club are not listed, returned, counted or changed.
9. All four tables are in the full data export (#32), with a plain-word header for each new column.

## Screens and states

None. The member page showing terms and household is #123; the admin screen for household rules belongs with the membership type screen (#121).

## Settings

None new. Term dates read the existing `club.fiscalYearStart`.

## Out of scope

- Moving a term to grace or lapsed on a schedule, and renewal reminders (#139).
- Creating terms and households from an application (#128) and from a CSV (#145).
- Changing a household's primary member or its type, and deleting rules.
- Good standing conditions beyond a current term (bylaws rules); the voter list counts every current voting term.

## Assumptions

- Built in two pull requests: the tables, export and household functions first; terms, roster counts and the voter list second.
- Household membership is current state with history (`removed_at`), not dated like terms, so "two households at once" means two current rows; a partial unique index enforces it without the `btree_gist` extension.
- The primary member is priced and votes by the membership type itself; household members by their rule. A household member's price is prorated by the type's proration rule like the primary's.
- That a household member's rule is of the household's type is checked by the app, not the database (it would need the type copied onto every member row); a term's rule is checked by a foreign key.
- `max_members` is checked when a member is added, with the household row locked so two concurrent adds can't both pass; it is not a database constraint. Lowering it later doesn't remove anyone.
- A rule name is trimmed, 1 to 100 characters; `max_members` is 1 to 20; a rule's price is at most 10,000,000 cents, as for types.
- "Current" uses status only, not dates: #139 moves terms between statuses each day.
- A new term starts as `pending` (the default) or `active`; a retired type takes no new terms. A household member's rule is found from their current household of the term's type, so add them to the household before creating their term.
- `households` in the roster counts is the number of households with a current member whose current term is of the household's type.
- `MembershipError` has the same `field` and `code` shape as `MembershipTypeError`.
