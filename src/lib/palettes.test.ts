import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCENTS, isAccent, PALETTES } from "./look";
import { contrast, parseHex, readableOn, type Rgb } from "./readableColor";

const css = readFileSync("src/index.css", "utf8");

/** Alle Werte eines Blocks, dessen Selektor genau diese Zeile enthält */
function tokens(selector: string): Record<string, Rgb> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} fehlt in index.css`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+): (\d+) (\d+) (\d+);/g)].map((m) => [m[1], [Number(m[2]), Number(m[3]), Number(m[4])]]));
}

const MODES = [
  { mode: "hell", base: () => tokens("  :root"), prefix: "", chart: 2.4 },
  { mode: "dunkel", base: () => tokens('  [data-theme="dark"]'), prefix: '[data-theme="dark"] ', chart: 3 },
] as const;

describe.each(PALETTES)("Farbwelt %s", (palette) => {
  it.each(MODES)("ist $mode gut lesbar", ({ base, prefix, chart }) => {
    const t = { ...base(), ...tokens(`${prefix}[data-palette="${palette}"]`) };
    for (const surface of [t.canvas, t.surface]) {
      for (const text of [t.ink, t.subtle, t.brand, t.positive, t.negative, t.warning]) expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
      for (const accent of ACCENTS) if (accent !== "match") expect(contrast(tokens(`${prefix}[data-accent="${accent}"]`).brand, surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(t.subtle, t.fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["on-brand"], t.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["on-action"], t.action)).toBeGreaterThanOrEqual(7);
    for (let slot = 1; slot <= 8; slot++) expect(contrast(t[`chart-${slot}`], t.surface)).toBeGreaterThanOrEqual(chart);
  });
});

describe("Eigene Akzentfarbe", () => {
  it("wird so weit angepasst, dass man sie lesen kann", () => {
    const white: Rgb = [255, 255, 255];
    const black: Rgb = [0, 0, 0];
    expect(contrast(readableOn(parseHex("#ffff00"), [white]), white)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(readableOn(parseHex("#000080"), [black]), black)).toBeGreaterThanOrEqual(4.5);
    expect(readableOn(parseHex("#1b68c8"), [white])).toEqual([27, 104, 200]);
  });

  it("nimmt nur gültige Farben an", () => {
    expect(isAccent("#7c90ff")).toBe(true);
    expect(isAccent("match")).toBe(true);
    expect(isAccent("red; }")).toBe(false);
  });
});
