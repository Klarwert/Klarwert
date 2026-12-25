import { ChartFrame, type TooltipRow } from "./ChartFrame";
import { chartColor, type ChartColor } from "./colors";

export interface BarSeries {
  name: string;
  values: number[];
  color: ChartColor;
}

interface BarChartProps {
  labels: string[];
  titles?: string[];
  series: BarSeries[];
  label: string;
  height?: number;
  format: (value: number) => string;
  formatAxis?: (value: number) => string;
  extraRows?: (index: number) => TooltipRow[];
  /** series ist null, wenn der Zeitraum als Ganzes gemeint ist (Eingabetaste). */
  onSelect?: (index: number, series: number | null) => void;
}

const MAX_BAR = 26;
const GAP = 2;

/** Balken nebeneinander, mit gemeinsamer Nulllinie. Negative Werte zeigen nach unten. */
export function BarChart({ labels, titles, series, label, height = 220, format, formatAxis = format, extraRows, onSelect }: BarChartProps) {
  return (
    <ChartFrame
      labels={labels}
      titles={titles}
      values={series.flatMap((s) => s.values)}
      height={height}
      centered
      zeroBased
      label={label}
      legend={series.map(({ name, color }) => ({ name, color }))}
      formatAxis={formatAxis}
      onSelect={onSelect && ((i, side) => onSelect(i, side === null ? null : Math.min(series.length - 1, Math.max(0, Math.floor(side * series.length)))))}
      tooltip={(i) => [...series.map((s) => ({ name: s.name, color: s.color, value: format(s.values[i]) })), ...(extraRows?.(i) ?? [])]}
    >
      {({ x, y, band, top, bottom, active }) => {
        const bar = Math.max(2, Math.min(MAX_BAR, (band * 0.68 - GAP * (series.length - 1)) / series.length));
        const group = bar * series.length + GAP * (series.length - 1);
        return (
          <>
            {active !== null && <rect x={x(active) - band / 2} y={top} width={band} height={bottom - top} rx={6} fill="rgb(var(--fill))" />}
            {series.map((s, si) =>
              s.values.map((value, i) =>
                value === 0 ? null : (
                  <path
                    key={`${s.name}-${i}`}
                    d={barPath(x(i) - group / 2 + si * (bar + GAP), bar, y(0), y(value))}
                    fill={chartColor(s.color)}
                    opacity={active === null || active === i ? 1 : 0.45}
                  />
                ),
              ),
            )}
          </>
        );
      }}
    </ChartFrame>
  );
}

/** Rechteck, das nur am Wertende abgerundet ist. */
function barPath(x: number, width: number, base: number, end: number): string {
  const size = Math.abs(end - base);
  const radius = Math.min(5, width / 2, size);
  const sign = end < base ? 1 : -1;
  return `M${x},${base}V${end + sign * radius}Q${x},${end} ${x + radius},${end}H${x + width - radius}Q${x + width},${end} ${x + width},${end + sign * radius}V${base}Z`;
}
