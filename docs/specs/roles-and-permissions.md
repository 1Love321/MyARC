# Roles and permissions

Requirements: P0-08
Issue: #14

## The job

Let a club decide who may do what: modules declare the permissions they check, the club bundles them into roles, and grants a role to a position, a committee or a person.

## Who uses it

Contributors writing later features (they declare permissions and call `can`), the installer (it seeds the default roles), and later the positions screen. No screen in this issue.

## Acceptance criteria

1. Permissions are declared in code: each module in `src/lib/modules/registry.ts` lists its permissions with `definePermissions(module, names)`, giving keys such as `finance.post`, and `src/lib/permissions/catalog.ts` builds the catalog from them (see modules.md). Every key has a description in `messages/en-US.json` under `permissions.<key>`; a test fails if one is missing.
2. Roles and grants are club data in three tables, each with `club_id` and the club policy: `role` (`key` unique per club, optional `name`), `role_permission` (`role_id`, `permission`) and `role_grant` (`role_id` and exactly one of `person_id`, `position_id`, `committee_id`, enforced by a check constraint).
3. `grantRole(tx, actor, roleId, subject)` grants a role to `{ person }`, `{ position }` or `{ committee }`; `revokeRole(tx, actor, roleId, subject)` removes it. Granting the same role to the same subject twice keeps one grant. Each grant and each revoke that changes something writes an audit entry (`role.grant`, `role.revoke`) in the same transaction.
4. `can(tx, personId, permission)` returns true when any role holding that permission is granted to the person directly, to a position they hold, or to a committee they belong to; otherwise false. Which positions and committees a person holds comes from subject sources registered with `registerSubjectSource`, so the positions issue (#15) and committees plug in without changing `can`.
5. `seedDefaultRoles(tx, actor)` creates the Administrator, Treasurer, Membership manager and Member roles for the transaction's club from `src/lib/permissions/default-roles.json`, with an audit entry per role. Running it again changes nothing. The code has no check on a role's key: what a role allows comes only from its permission rows.
6. A permission key that is not in the catalog is rejected by `can` and by the seed data test.
7. Cross-club isolation: a role or person from another club cannot be granted (`grantRole` throws), and a grant in one club never makes `can` true in another.

## Screens and states

None.

## Settings

None.

## Out of scope

- The `position`, `position_term` and committee tables, and their subject sources (#15 and later).
- Granting the Member role to every member (needs membership terms, Phase 1).
- Screens to edit roles or grants; the positions screen is #22.
- Creating custom roles or changing a role's permissions through a function; the seed and later admin screens cover that.

## Assumptions

- All functions take the caller's `withClub` transaction (`tx`), like `recordAudit`, so a grant and its audit entry commit together, and a page can check several permissions in one transaction. The issue wrote `can(personId, permission)`; the club comes from the transaction.
- A grant has three nullable subject columns rather than a type and an ID, so the person column has a foreign key now and #15 can add one for positions. `position_id` and `committee_id` have no foreign key until those tables exist.
- Foreign keys bypass row-level security, so `role_permission` and `role_grant` point at a role, and `role_grant` at a person, through composite keys on `(club_id, id)`: the database rejects a row pointing into another club. This adds a unique `(club_id, id)` constraint to `person`. `grantRole` also checks the role and person first, so it can throw `RoleGrantError` instead of a database error.
- Every query filters on the transaction's club as well as relying on row-level security (ADR 0002). Subject and role IDs must be UUIDs; a malformed subject throws `RoleGrantError`.
- A default role's display name comes from the message file (`roles.<key>`) while `name` is null; a club that renames a role stores its own `name`.
- Default role permissions: Administrator has every permission in the catalog (a test keeps this true); Treasurer has the finance permissions, and Membership manager the membership permissions, each with `admin.access` and `directory.view`; Member can view the member directory. Role keys are camelCase (`membershipManager`) to match message keys.
- Phase 0's catalog: `admin.access`, `admin.settings`, `admin.roles`, `admin.positions`, `membership.view`, `membership.manage`, `finance.view`, `finance.post`, `directory.view`. Later modules add theirs.
- Subject sources are registered in process memory; `registerSubjectSource` returns a function that removes the source, which tests use.
- The tests stand in for the positions and committees modules with registered subject sources and made-up position and committee IDs.
- Revoking deletes the grant row; the audit entry keeps the record.
