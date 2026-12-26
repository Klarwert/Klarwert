import { useId } from "react";
import { ChartFrame, type TooltipRow } from "./ChartFrame";
import { chartColor, type ChartColor } from "./colors";
import { smoothPath, stepPath, type Point } from "./scale";

export interface LineSeries {
  name: string;
  values: (number | null)[];
  color: ChartColor;
  /** Stufen für Werte, die sich nur an einzelnen Tagen ändern */
  step?: boolean;
  dashed?: boolean;
}

interface LineChartProps {
  labels: string[];
  titles?: string[];
  series: LineSeries[];
  /** Zusammenfassung für Screenreader */
  label: string;
  height?: number;
  /** Fläche unter der ersten Linie */
  area?: boolean;
  zeroBased?: boolean;
  /** Ohne Werteachse. Dafür zeigt eine gestrichelte Linie, wo die erste Reihe begonnen hat. */
  quiet?: boolean;
  format: (value: number) => string;
  formatAxis?: (value: number) => string;
  extraRows?: (index: number) => TooltipRow[];
  /** Punkte auf der ersten Linie, z. B. Käufe und Verkäufe. Was sie bedeuten, steht im Tooltip. */
  markers?: { index: number; color: ChartColor }[];
  dates?: string[];
  onRange?: (from: number, to: number) => void;
  selection?: [number, number] | null;
}

export function LineChart({ labels, titles, series, label, height = 240, area = true, zeroBased, quiet = false, format, formatAxis = format, extraRows, markers, dates, onRange, selection }: LineChartProps) {
  const gradient = useId();
  const values = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  return (
    <ChartFrame
      labels={labels}
      titles={titles}
      values={values}
      height={height}
      zeroBased={zeroBased}
      quiet={quiet}
      label={label}
      legend={series.map(({ name, color }) => ({ name, color }))}
      formatAxis={formatAxis}
      dates={dates}
      onRange={onRange}
      selection={selection}
      tooltip={(i) => [
        ...series.map((s) => ({ name: s.name, color: s.color, value: s.values[i] === null ? "–" : format(s.values[i]) })),
        ...(extraRows?.(i) ?? []),
      ]}
    >
      {({ x, y, left, right, top, bottom, active }) => {
        const paths = series.map((s) => {
          const points = s.values.flatMap<Point>((v, i) => (v === null ? [] : { x: x(i), y: y(v) }));
          return { ...s, points, d: s.step ? stepPath(points) : smoothPath(points) };
        });
        const first = paths[0];
        const start = quiet ? first?.points[0] : undefined;
        const end = quiet && active === null ? first?.points[first.points.length - 1] : undefined;
        return (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={chartColor(first?.color ?? 1)} stopOpacity={quiet ? 0.2 : 0.16} />
                <stop offset="100%" stopColor={chartColor(first?.color ?? 1)} stopOpacity={0} />
              </linearGradient>
            </defs>
            {area && first && first.points.length > 1 && (
              <path d={`${first.d}L${first.points[first.points.length - 1].x},${bottom}L${first.points[0].x},${bottom}Z`} fill={`url(#${gradient})`} />
            )}
            {start && <line x1={left} x2={right} y1={start.y} y2={start.y} stroke="rgb(var(--subtle))" strokeOpacity={0.45} strokeWidth={1.25} strokeDasharray="1.5 5" strokeLinecap="round" />}
            {[...paths].reverse().map((s) => (
              <path
                key={s.name}
                d={s.d}
                fill="none"
                stroke={chartColor(s.color)}
                strokeWidth={quiet ? 2.5 : 2}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={s.dashed ? "5 5" : undefined}
              />
            ))}
            {end && <circle cx={end.x} cy={end.y} r={5} fill={chartColor(first.color)} stroke="rgb(var(--surface))" strokeWidth={2} />}
            {markers?.map(({ index, color }, i) => {
              const value = first?.values[index];
              return value === null || value === undefined ? null : (
                <circle key={i} cx={x(index)} cy={y(value)} r={4} fill={chartColor(color)} stroke="rgb(var(--surface))" strokeWidth={2} />
              );
            })}
            {active !== null && (
              <>
                <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} stroke="rgb(var(--subtle))" strokeOpacity={0.5} strokeWidth={1} />
                {paths.map((s) => {
                  const value = s.values[active];
                  return value === null || value === undefined ? null : (
                    <circle key={s.name} cx={x(active)} cy={y(value)} r={4.5} fill={chartColor(s.color)} stroke="rgb(var(--surface))" strokeWidth={2} />
                  );
                })}
              </>
            )}
          </>
        );
      }}
    </ChartFrame>
  );
}
