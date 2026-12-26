/** Rechenteil der Diagramme: runde Achsenwerte und Kurven, ohne Bibliothek. */

/** Runde Achsenwerte, die den Bereich abdecken, z. B. 0, 500, 1000. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    const pad = Math.abs(min) || 1;
    return niceTicks(min - pad / 2, max + pad / 2, count);
  }
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= rough) ?? 10 * power;
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  // Aus ganzen Vielfachen rechnen, sonst summieren sich Rundungsfehler (0.30000000000000004).
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Weiche Kurve durch alle Punkte (monotone kubische Interpolation nach Fritsch und Carlson).
 * Sie schwingt nie über die Werte hinaus, zeigt also keine Höchststände, die es nicht gab.
 */
export function smoothPath(points: Point[]): string {
  if (points.length === 0) return "";
  if (points.length < 3) return points.map((p, i) => `${i === 0 ? "M" : "L"}${r(p.x)},${r(p.y)}`).join("");
  const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x || 1));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === points.length - 1) return slopes[i - 1];
    const [a, b] = [slopes[i - 1], slopes[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let path = `M${r(points[0].x)},${r(points[0].y)}`;
  for (let i = 1; i < points.length; i += 1) {
    const [from, to] = [points[i - 1], points[i]];
    const third = (to.x - from.x) / 3;
    path += `C${r(from.x + third)},${r(from.y + tangents[i - 1] * third)} ${r(to.x - third)},${r(to.y - tangents[i] * third)} ${r(to.x)},${r(to.y)}`;
  }
  return path;
}

export function stepPath(points: Point[]): string {
  return points.map((p, i) => (i === 0 ? `M${r(p.x)},${r(p.y)}` : `H${r(p.x)}V${r(p.y)}`)).join("");
}

/** Jeder wievielte Text passt auf die Achse, ohne dass sich Beschriftungen berühren? */
export function labelStep(labels: string[], width: number): number {
  const widest = labels.reduce((max, l) => Math.max(max, l.length), 1) * 6.2 + 18;
  return Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor(width / widest))));
}

const monthOf = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60, 120];

/** Achsenbeschriftung bei langen Zeiträumen: immer der Monatsanfang, in gleichen Abständen. Liefert die Stellen in `dates`. */
export function monthTicks(dates: string[], wanted: number): number[] {
  if (dates.length < 2) return [];
  const span = monthOf(dates[dates.length - 1]) - monthOf(dates[0]);
  const step = MONTH_STEPS.find((s) => span / s <= Math.max(1, wanted)) ?? 240;
  return dates.flatMap((date, i) => (i > 0 && Math.floor(monthOf(date) / step) !== Math.floor(monthOf(dates[i - 1]) / step) ? [i] : []));
}

/** Ab hier zeigt die Achse Monate statt Tage */
export const LONG_SPAN_DAYS = 92;
export const spanDays = (dates: string[]) => (dates.length > 1 ? Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86_400_000) : 0);

const r = (value: number) => Math.round(value * 10) / 10;
