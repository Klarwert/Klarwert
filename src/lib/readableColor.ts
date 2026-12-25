/** Farbe als [Rot, Grün, Blau] von 0 bis 255 */
export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrast nach WCAG, 1 bis 21 */
export function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** Ab hier ist auch kleiner Text gut lesbar. */
const READABLE = 4.5;

/** Hellt die Wunschfarbe auf oder dunkelt sie ab, bis sie sich auf allen genannten Flächen lesen lässt. */
export function readableOn(color: Rgb, surfaces: Rgb[]): Rgb {
  const target = luminance(surfaces[0]) < 0.2 ? 255 : 0;
  for (let mix = 0; mix < 1; mix += 0.02) {
    const mixed = color.map((c) => Math.round(c + (target - c) * mix)) as Rgb;
    if (surfaces.every((surface) => contrast(mixed, surface) >= READABLE)) return mixed;
  }
  return [target, target, target];
}
