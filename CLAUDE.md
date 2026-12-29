# Commands
Same commands in bash and PowerShell. Node.js version is in .nvmrc (26 LTS); pnpm 12 (`npm install -g pnpm@12.29.0`).
- Install: pnpm install
- Database for development: docker compose --profile dev up -d dev-db (in cloud sessions there is no Docker; the setup script starts PostgreSQL locally)
- Apply database migrations: pnpm db:migrate; after changing src/db/schema/, generate one with pnpm db:generate --name <topic>
- Dev server: pnpm dev (http://localhost:3000)
- Type-check: pnpm typecheck
- Lint: pnpm lint (warnings fail)
- Unit tests: pnpm test; one file: pnpm vitest run path/to/file.test.ts (each run uses a new migrated database, dropped at the end, so the database login must be allowed to create databases)
- End-to-end and accessibility: pnpm e2e (builds the app first; screenshots land in screenshots/)
- Type-check, lint and unit tests together: pnpm check
- Regenerate src/ui/tokens.css after the design system changes: pnpm tokens
- Development database URL: postgres://myarc:myarc-dev-only@localhost:5432/myarc
- Run the install as a club would: docker compose up -d (web on http://localhost:3000, worker, PostgreSQL; secrets generated into the myarc-secrets volume); check that recreating the containers keeps the volumes: docker/check-volumes.sh (bash only; CI runs it)

# Workflow
- Never commit to main. People work on fix/<topic> or feature/<topic>; unattended runs use claude/<issue>-<topic>, follow .claude/worker.md and merge their own pull request once CI passes on the merged commit.
- Follow docs/README.md, "Building one feature with Claude Code": spec, plan, tests first, proof, review, pull request.
- Read the spec in docs/specs/, the related decisions in docs/adr/ and the phase requirements in docs/requirements/ before planning.
- Keep each pull request to one issue; write "Closes #<number>" in its description.
- Show command output and screenshots as proof, not a summary.

# Conventions
- Use the terms in docs/glossary.md in code and UI text
- Every table has club_id (use clubIdColumn() and clubPolicy() from src/db); app code reaches the database only through withClub from @/db
- Settings live in the database and the admin UI, never in new env vars
- UI uses only components from src/ui and tokens from the design system in docs/design/system/
- Money is integer cents in a double-entry ledger; reverse a posted entry, never edit it
- WCAG 2.2 AA is the minimum for every screen; accessibility checks are part of done

# Pitfalls
- Secrets are encrypted with the master key; use src/lib/secrets
- State rules and form templates are data in packs/, not code
- Never put real member data in tests, fixtures, screenshots or issues; use sample data such as callsign N0CALL
- PostgreSQL returns rows in no set order without ORDER BY; when a test compares audit entries in order, read them with .orderBy(auditEntry.seq)
