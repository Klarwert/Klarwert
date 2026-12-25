import { smoothPath } from "./scale";

const WIDTH = 80;
const HEIGHT = 26;

/** Kleiner Verlauf ohne Achsen, rein zur Orientierung. Grün oder Rot steht nur für die Richtung. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="h-[26px] w-20" aria-hidden="true" />;
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const points = values.map((v, i) => ({
    x: 2 + (i / (values.length - 1)) * (WIDTH - 4),
    y: HEIGHT - 3 - ((v - min) / range) * (HEIGHT - 6),
  }));
  const rising = values[values.length - 1] >= values[0];
  return (
    <svg width={WIDTH} height={HEIGHT} aria-hidden="true">
      <path d={smoothPath(points)} fill="none" stroke={rising ? "rgb(var(--positive))" : "rgb(var(--negative))"} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
