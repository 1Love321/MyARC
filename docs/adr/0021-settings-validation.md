# 0021. Settings validation: zod

Status: Accepted (December 27, 2026)

## Decision

**zod** 4.6.x (`zod` 4.6.7, MIT) declares the type and the allowed values of each club setting in `src/lib/settings/registry.ts`. `setSetting` validates with it before storing, and `getSetting` validates what it reads.

## Reasons

- The settings issue (#4) asks for a zod schema per setting.
- One schema gives both the TypeScript type and the runtime check, so a setting's type can't drift from its validation.
- Maintained (4.6.7 published October 12, 2026), MIT, no dependencies, and already in the lockfile through ESLint's tooling.

## Alternatives

- **Valibot** (MIT). Smaller bundles, but settings are read on the server, where size doesn't matter.
- **Hand-written type guards.** No new package, but each setting would need its type and its check written separately.

## Consequences

- Later forms (the admin area) can reuse the same schemas for their own validation.

## Sources

- [npm: zod](https://www.npmjs.com/package/zod), 4.6.7 published October 12, 2026, checked December 27, 2026
