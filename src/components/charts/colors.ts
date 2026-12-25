import type { WealthGroup } from "@/lib/portfolio/allocation";

/** Feste Reihenfolge, nie weiterzählen: Ab der neunten Reihe gibt es nur noch „Sonstige“. */
const MAX_SERIES = 8;

/** Platz in der Palette, eine Farbe mit fester Bedeutung oder die Farbe, die zu einer Kategorie gehört (#rrggbb). */
export type ChartColor = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | "other" | "positive" | "negative" | "subtle" | "ink" | "brand" | `#${string}`;

const HEX = /^#[0-9a-f]{6}$/i;

export function chartColor(color: ChartColor): string {
  if (typeof color === "string" && color.startsWith("#")) return HEX.test(color) ? color : "rgb(var(--chart-other))";
  if (color === "positive" || color === "negative" || color === "subtle" || color === "ink" || color === "brand") return `rgb(var(--${color}))`;
  return `rgb(var(--chart-${color}))`;
}

export function slotColor(index: number): ChartColor {
  return index < MAX_SERIES ? ((index + 1) as ChartColor) : "other";
}

/** Jede Anlageart behält überall ihre Farbe, egal wie groß ihr Anteil gerade ist. */
export const WEALTH_COLORS: Record<WealthGroup, ChartColor> = {
  etf: 1,
  crypto: 2,
  cash: 3,
  commodity: 6,
  fund: 5,
  savings: 7,
  stock: 4,
  bond: 8,
  other: "other",
};
