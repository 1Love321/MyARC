# 0021. Interface libraries: React Aria Components and lucide-react

Status: Accepted (December 27, 2026)

## Decision

- **react-aria-components** 1.23.0 (Apache-2.0) for controls, as ADR 0013 and `.claude/rules/ui.md` already say.
- **lucide-react** 1.96.0 (ISC) for icons, as `.claude/rules/ui.md` says.

Both are pinned exactly in `package.json`.

## Reasons

- React Aria handles keyboard use, focus and screen reader names for each control, which P0-18 needs. Released December 2, 2026.
- lucide-react has the icons the design system names (check-circle, clock, x-circle, info) and tree-shakes to the icons used. Released December 23, 2026.
- Both licenses are permissive and compatible with AGPL-3.0.

## Sources

- [npm: react-aria-components](https://www.npmjs.com/package/react-aria-components), 1.23.0, checked December 27, 2026
- [npm: lucide-react](https://www.npmjs.com/package/lucide-react), 1.96.0, checked December 27, 2026
