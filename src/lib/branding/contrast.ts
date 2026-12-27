// WCAG 2.2 contrast and OKLCH lightness moves, for club colors (P0-06).
// Colors are "#rrggbb" in and lowercase "#rrggbb" out; anything else is rejected, so only
// checked values can reach the club's style block.

type Rgb = [number, number, number];
type Oklch = { l: number; c: number; h: number };

const HEX = /^#[0-9a-f]{6}$/i;

export function parseHex(color: string): Rgb {
  if (!HEX.test(color)) throw new TypeError(`Not a #rrggbb color: ${JSON.stringify(color)}`);
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as Rgb;
}

/** Lowercase #rrggbb, or null when the color is outside sRGB. */
function toHex(rgb: Rgb, clamp = false): string | null {
  const eps = 1e-6;
  if (!clamp && rgb.some((v) => v < -eps || v > 1 + eps)) return null;
  return "#" + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}

export function normalizeHex(color: string): string {
  return toHex(parseHex(color), true)!;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.sign(v) * Math.abs(v) ** (1 / 2.4) - 0.055);

function luminance(color: string): number {
  const [r, g, b] = parseHex(color).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG 2.2 contrast ratio of two colors, from 1 to 21, in either order. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// OKLab (Björn Ottosson), through linear sRGB.
function toOklch(color: string): Oklch {
  const [r, g, b] = parseHex(color).map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

function fromOklch({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(fromLinear) as Rgb;
}

/** The OKLCH lightness of a color, from 0 to 1. */
export function lightnessOf(color: string): number {
  return toOklch(color).l;
}

/** The OKLCH hue of a color, in degrees. */
export function hueOf(color: string): number {
  return toOklch(color).h;
}

/** The color at OKLCH lightness l with the given hue, lowering chroma until it fits in sRGB. */
export function atLightness(l: number, c: number, h: number): string {
  const exact = toHex(fromOklch({ l, c, h }));
  if (exact) return exact;
  let [lo, hi] = [0, c];
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (toHex(fromOklch({ l, c: mid, h }))) lo = mid;
    else hi = mid;
  }
  return toHex(fromOklch({ l, c: lo, h }), true)!;
}

export type Direction = "darker" | "lighter";

/**
 * Moves a color's OKLCH lightness in steps of 0.001, keeping its hue, and returns the first
 * color (checked after rounding to hex) for which `passes` is true, or null at black or white.
 */
export function moveLightness(color: string, direction: Direction, passes: (hex: string) => boolean, from = 0): string | null {
  const { l, c, h } = toOklch(color);
  const sign = direction === "darker" ? -1 : 1;
  for (let step = Math.round(from * 1000); step <= 1000; step++) {
    const next = l + (sign * step) / 1000;
    if (next < 0 || next > 1) break;
    const hex = step === 0 ? normalizeHex(color) : atLightness(next, c, h);
    if (passes(hex)) return hex;
  }
  return null;
}

/** Shifts lightness by exactly `amount` (negative is darker), keeping hue. */
export function shiftLightness(color: string, amount: number): string {
  const { l, c, h } = toOklch(color);
  return atLightness(Math.min(1, Math.max(0, l + amount)), c, h);
}

/** The chroma and hue of a color, for building other colors in its family. */
export function chromaHue(color: string): { c: number; h: number } {
  const { c, h } = toOklch(color);
  return { c, h };
}

/**
 * Returns `color` if it reaches `target` on `ground`; otherwise the color of the same hue whose
 * lightness is nearest to it and reaches `target`; null if no lightness does.
 */
export function suggestFix(color: string, ground: string, target: number): string | null {
  const passes = (hex: string) => contrastRatio(hex, ground) >= target;
  if (passes(normalizeHex(color))) return normalizeHex(color);
  return nearestPassing(color, passes);
}

/** The passing color of the same hue whose lightness is nearest to `color`'s, or null. */
export function nearestPassing(color: string, passes: (hex: string) => boolean): string | null {
  const l = lightnessOf(color);
  const options = (["darker", "lighter"] as const)
    .map((d) => moveLightness(color, d, passes))
    .filter((hex): hex is string => hex !== null);
  options.sort((a, b) => Math.abs(lightnessOf(a) - l) - Math.abs(lightnessOf(b) - l));
  return options[0] ?? null;
}
