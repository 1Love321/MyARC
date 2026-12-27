# Contrast check and club theme

Requirements: P0-06
Issue: #25

## The job

The app checks any color pair against WCAG 2.2 contrast, suggests a passing color with the same hue, and turns a club's primary and secondary colors into a small style block that keeps every club's screens at WCAG 2.2 AA.

## Who uses it

Administrators, through the club branding settings that come later (this issue builds the library they use). Members see the result on every page.

## Acceptance criteria

1. `contrastRatio(a, b)` in `src/lib/branding/contrast.ts` returns the WCAG 2.2 contrast ratio of two hex colors, in either order: #777777 on white is 4.48:1 (to two places), black on white 21:1, a color on itself 1:1.
2. `suggestFix(color, ground, target)` returns `color` unchanged when it already reaches `target` on `ground`; otherwise it returns the color of the same OKLCH hue whose lightness is nearest to `color`'s and that reaches `target`, as a hex value; it returns `null` when no lightness reaches `target`.
3. `clubTheme(colors)` in `src/lib/branding/theme.ts` returns CSS whose declarations set only `--brand`, `--brand-strong`, `--brand-soft`, `--on-brand`, `--header` and `--on-header`, in a light block (`:root`) and dark blocks that use the same selectors as `src/ui/tokens.css`.
4. With no primary color the CSS sets no brand token; with no secondary color it sets no header token; with neither it is empty.
5. The derived values follow `docs/design/system/brand/2-club-branding.md`: a primary color that already passes is used exactly; Maroon #8C1D2F keeps its light `brand` and Gold #E8B923 keeps its dark `brand`; the derived values match the design system's examples table; each derived color keeps the chosen color's hue.
6. For a set of sample colors (dark, light, saturated, grey, and the examples in the design system), in both themes, every text pair the theme creates reaches 4.5:1: `brand` on `surface`, `surface-raised`, `surface-sunken` and `brand-soft`; `on-brand` on `brand` and `brand-strong`; `ink` on `brand-soft`; `on-header` on `header`. Every control pair reaches 3:1: `brand` and `brand-strong` fills on `surface`, `surface-raised` and `surface-sunken`.
7. A color that isn't a 6-digit hex value is rejected with an error, so nothing else can reach the CSS.

## Screens and states

None. The branding settings screen, its preview and its warnings come with the club settings screens.

## Settings

The primary and secondary colors are club settings in the database (club branding, later issue). This library takes them as arguments and reads nothing itself.

## Out of scope

The settings screen and preview, storing and caching the style block, logo contrast checks, and inlining the values in emails.

## Assumptions

- Contrast uses the WCAG 2.2 relative luminance formula with the 0.04045 sRGB threshold.
- Colors are accepted as `#rrggbb` (any case) and returned as lowercase `#rrggbb`; shorthand and other formats are rejected.
- Lightness and hue use OKLCH; when a lightness is out of sRGB at the chosen chroma, chroma is lowered until it fits, as the design system says. Each candidate is checked again after rounding to hex.
- `suggestFix` searches lightness in steps of 0.001 in both directions and takes the nearer passing one.
- `brand-soft` takes the brand's hue at the fixed lightness (0.94 light, 0.27 dark) with chroma capped (0.04 light, 0.05 dark); a grey primary gives a grey `brand-soft`.
- `brand-strong` is `brand` moved 0.07 darker (light) or 0.08 lighter (dark); if that would break a pair, it moves further in the same direction until every pair passes. A primary within that distance of black (light) or white (dark) gives a `brand-strong` at black or white, which can equal `brand`.
- `brand` is checked on `surface`, `surface-raised`, `surface-sunken` and `brand-soft` in both themes, since buttons and links appear on all of them. That is stricter than the design system, which lists `surface-raised` only for dark and `surface` only for light.
- The header uses the secondary color in both themes, as a brand band; `on-header` is white or the light theme's `ink` (#172126), whichever reaches the higher ratio. If neither reaches 4.5:1, the lightness is moved to the nearest value where one does.
- The style block uses `:root` for light and the same dark selectors as `src/ui/tokens.css` (the `prefers-color-scheme` media query and `:root[data-theme="dark"]`) rather than the design system's plain `[data-theme]` selectors, so it also follows the device setting; it must load after `tokens.css`.
- If no lightness gives a passing header or brand, the library throws rather than return a failing pair (no 6-digit color has been found that does this).
- `deriveClubColors` returns the derived values per theme and whether `brand` (per theme) and `header` changed from the chosen color, for the preview and the "We darkened your gold" sentence later.
- The examples table in the design system is checked exactly for maroon and gold, and within 1 per channel for green, since the table's rounding isn't stated (the library gives #2a792e and #519f53 where the table has #29782D and #529F53).
