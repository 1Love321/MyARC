# 0020. Interface text: next-intl and eslint-plugin-i18next

Status: Accepted (December 27, 2026)

## Decision

- **next-intl** 4.17.x (`next-intl` 4.17.5, MIT) loads interface text from `messages/<locale>.json`. US English (`en-US`) is the only locale for now, so there is no locale in the URL; `src/i18n/request.ts` always answers `en-US`.
- **eslint-plugin-i18next** 6.1.x (`eslint-plugin-i18next` 6.1.5, ISC) runs `no-literal-string` in `jsx-only` mode on `src/app` and `src/ui`, so text written straight into JSX fails `pnpm lint`.
- Message keys are type-checked against `messages/en-US.json` through next-intl's `AppConfig`, and a unit test checks every key the code uses is in the file.
- Dates, times and money format through `src/lib/format.ts`, which takes the club's time zone from the caller. next-intl's own time zone setting is left unset.

## Reasons

- next-intl is the usual choice for the Next.js App Router: it works in server components, has no build step and types keys from the message file. The release was 4 days old when chosen (supply-chain minimum met by pnpm's policy check).
- eslint-plugin-i18next works with ESLint 9 flat config and checks attributes such as `alt` and `aria-label`, not only text between tags. Its last release was June 28, 2026.
- Formatting helpers with a required time zone make it impossible to format a club date without saying which zone, which a request-wide setting would hide.

## Alternatives

- **react-intl / FormatJS** (BSD-3-Clause). Mature, but needs more setup for server components.
- **`react/jsx-no-literals`** from eslint-plugin-react, already installed. Needs no new package, but checking attributes means listing every allowed string, `className` values included.

## Consequences

- next-intl brings `@swc/core` and `@parcel/watcher` for its optional message extractor; `pnpm-workspace.yaml` denies their install scripts because they are not used.
- The plugin skips text inside variables named in capitals only (such as `const A = ...`); components use normal names, so this does not weaken the check in practice.
- Adding a locale means adding its message file and listing it in `src/i18n/config.ts`; choosing a member's locale is a later decision.

## Sources

- [npm: next-intl](https://www.npmjs.com/package/next-intl), 4.17.5 published December 23, 2026, checked December 27, 2026
- [npm: eslint-plugin-i18next](https://www.npmjs.com/package/eslint-plugin-i18next), 6.1.5 published June 28, 2026, checked December 27, 2026
