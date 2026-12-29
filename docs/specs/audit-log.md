# Audit log

Requirements: P0-11
Issue: #5

## The job

Record who did what and when, with before and after values, in a log that cannot be quietly changed, so an officer or operator can prove the record is intact.

## Who uses it

Contributors writing later features (they call `recordAudit`), and the person who runs the install (they run `pnpm audit:verify`). No screen.

## Acceptance criteria

1. An `audit_entry` table has `club_id`, `seq`, `actor`, `action`, `target_type`, `target_id`, `before` and `after` (jsonb, nullable), `created_at`, `prev_hash` and `hash`. Its primary key is `(club_id, seq)`. It has the club policy like every other table.
2. `hash` is the SHA-256 (lowercase hex) of the canonical JSON of the entry's fields, `prev_hash` included. Canonical JSON sorts object keys at every level and has no spaces. The first entry of a club has `seq` 1 and `prev_hash` equal to the genesis value, 64 zeros. Each later entry has `seq` one more than the previous entry and `prev_hash` equal to its `hash`.
3. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on `audit_entry`, also for the table owner.
4. `recordAudit(tx, entry)` appends an entry for the transaction's club inside the caller's `withClub` transaction, so the entry commits or rolls back with the change it records. It takes a per-club transaction-level advisory lock first, so concurrent writers for one club keep a single chain: a test runs 20 `recordAudit` calls at once and gets `seq` 1 to 20 with every link intact.
5. `verifyChain(entries)` returns `{ ok: true, count }` for an intact chain, or `{ ok: false, seq, problem }` naming the first bad entry. It reports an entry whose fields no longer match its hash as `altered`, and a gap in `seq` or a `prev_hash` that does not match the previous entry as `missing` (naming the entry after the gap).
6. `pnpm audit:verify [club-id ...]` checks each named club, printing one line per club, and exits 0 when every chain is intact and 1 when any is not, naming the club and the entry. A test runs it against a real chain: intact (exit 0), then with an entry altered (exit 1, names the entry), then with a middle entry deleted (exit 1, names the entry after the gap). The test alters and deletes with the trigger disabled inside one transaction, so other tests never see it disabled.
7. With no club IDs, `pnpm audit:verify` checks every club when the connection role can see every club (a superuser or `BYPASSRLS` role, as in CI and the Docker development database). Otherwise it exits 2 and says to pass club IDs, rather than reporting success for clubs it cannot see. A club ID that is not a UUID or not a club also exits 2, and so does a database error, so exit 1 always means a broken chain.

## Screens and states

None.

## Settings

None.

## Out of scope

- Writing audit entries from features: each later feature calls `recordAudit`.
- A screen to browse the audit log.
- Detecting removal of the newest entries of a chain. A hash chain alone cannot tell a truncated chain from a shorter one; that needs the latest hash kept somewhere else (such as a backup or an external anchor), which is a later issue.
- Deleting a club that has audit entries; the trigger blocks it, deliberately.

## Assumptions

- `actor` and `target_id` are text, because there are no people or other domain tables yet. Later features store a person's ID or `system`.
- `created_at` is set in JavaScript (millisecond precision) and is part of the hash as an ISO 8601 string, so the hash does not depend on how PostgreSQL rounds timestamps.
- `before` and `after` are JSON objects or null; `recordAudit` rejects other values, because Drizzle parses a jsonb string a second time when reading it, so a string would hash differently on read. They are passed through `JSON.parse(JSON.stringify(...))` before hashing and storing, so values such as dates hash the same way they are stored in jsonb. Numbers must fit a JavaScript number exactly.
- The hashed object is `{ clubId, seq, actor, action, targetType, targetId, before, after, createdAt, prevHash }`, with missing `before`, `after` or `targetId` as `null`.
- The per-club lock is `pg_advisory_xact_lock(hashtext('myarc:audit'), hashtext(club_id::text))`. Two clubs whose IDs share a hash only wait for each other; they never share a chain.
- `recordAudit` reads the club from `app.club_id`, which `withClub` sets, so a caller cannot write an entry into another club's chain.
- `src/lib/audit` imports `withClub` with a relative `.ts` path (`../../db/index.ts`) instead of `@/db`, because the verify command runs under plain Node, which does not know the `@/` alias.
- The database tests for this feature live in `src/db/audit-log.test.ts`, beside `tenancy.test.ts`, because they need the connection directly (to disable the trigger), which ESLint allows only inside `src/db/`.
- CI connects as a superuser, so the no-argument command's exit-2 branch is tested only where the role is ordinary (cloud sessions); the test checks whichever branch the role allows.
- Listing every club for the no-argument command lives in `src/db/operator.ts`, which is not exported from `@/db`, because it needs the connection role and cannot go through `withClub`.
- `src/db/audit-log.test.ts` runs in a migrated database of its own (`useScratchDatabase()` in `src/db/scratch-database.ts`), dropped when the file ends. The all-clubs check reads every club, and other test files used to leave their sample clubs in the shared development database, so there it slowed down with every run until it hit the test timeout (#152). Since #219 every `pnpm test` run uses a scratch database of its own (`src/db/test-run-database.setup.ts`), so the development database no longer collects them. In its own database it sees exactly its two clubs, which the test asserts.
- The verify command exits 2 for a usage problem (bad club ID, clubs not listable), so a script can tell it apart from a broken chain (exit 1).
- With no club IDs, a club deleted between listing and checking is skipped rather than reported.
