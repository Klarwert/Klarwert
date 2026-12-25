import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useElementWidth } from "@/hooks/useElementWidth";
import { cn } from "@/lib/utils";
import { chartColor, type ChartColor } from "./colors";
import { labelStep, niceTicks } from "./scale";

export interface Geometry {
  x: (index: number) => number;
  y: (value: number) => number;
  /** Breite je Datenpunkt */
  band: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  active: number | null;
}

export interface TooltipRow {
  name: string;
  value: string;
  color?: ChartColor;
  strong?: boolean;
}

interface ChartFrameProps {
  labels: string[];
  /** Beschriftung im Tooltip, wenn sie ausführlicher sein soll als auf der Achse */
  titles?: string[];
  values: number[];
  height: number;
  /** Balken stehen in der Mitte ihres Feldes, Linien beginnen am Rand. */
  centered?: boolean;
  zeroBased?: boolean;
  /** Ohne Werteachse und Gitter, mit wenigen Daten unten. Den genauen Wert zeigt der Tooltip. */
  quiet?: boolean;
  legend?: { name: string; color: ChartColor }[];
  label: string;
  formatAxis: (value: number) => string;
  tooltip: (index: number) => TooltipRow[];
  /** Klick oder Eingabetaste auf einem Datenpunkt. side ist die Lage innerhalb des Feldes von 0 bis 1, per Tastatur null. */
  onSelect?: (index: number, side: number | null) => void;
  children: (geometry: Geometry) => ReactNode;
}

const TOP = 10;
const AXIS_HEIGHT = 26;
/** Der Punkt am Ende der Linie soll nicht angeschnitten werden. */
const DOT_SPACE = 6;
const QUIET_LABEL_WIDTH = 110;

export function Legend({ items }: { items: { name: string; color: ChartColor }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: chartColor(item.color) }} aria-hidden="true" />
          {item.name}
        </li>
      ))}
    </ul>
  );
}

export function TooltipCard({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="min-w-[150px] rounded-control bg-raised px-3 py-2 text-xs shadow-raised">
      <p className="mb-1 text-subtle">{title}</p>
      {rows.map((row) => (
        <p key={row.name} className="flex items-center justify-between gap-4 whitespace-nowrap leading-5">
          <span className="flex items-center gap-1.5 text-subtle">
            {row.color && <span className="size-2 rounded-full" style={{ background: chartColor(row.color) }} aria-hidden="true" />}
            {row.name}
          </span>
          <span className={row.strong ? "num font-semibold text-ink" : "num text-ink"}>{row.value}</span>
        </p>
      ))}
    </div>
  );
}

/** Achsen, Fadenkreuz und Tooltip für Linien- und Balkendiagramme. Bedienbar mit Maus und Pfeiltasten. */
export function ChartFrame({ labels, titles, values, height, centered = false, zeroBased = false, quiet = false, legend, label, formatAxis, tooltip, onSelect, children }: ChartFrameProps) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const min = values.length > 0 ? Math.min(...bounds(values, zeroBased)) : 0;
  const max = values.length > 0 ? Math.max(...bounds(values, zeroBased)) : 1;
  const ticks = quiet ? [] : niceTicks(min, max);
  const pad = (max - min || Math.abs(max) || 1) * 0.06;
  const [low, high] = quiet ? [min - pad, max + pad] : [ticks[0], ticks[ticks.length - 1]];
  const tickTexts = ticks.map(formatAxis);
  const gutter = quiet ? DOT_SPACE : Math.max(...tickTexts.map((text) => text.length)) * 6.4 + 12;

  const left = quiet ? DOT_SPACE : 0;
  const right = Math.max(left + 1, width - gutter);
  const bottom = height - AXIS_HEIGHT;
  const count = labels.length;
  const band = (right - left) / Math.max(1, centered ? count : count - 1);
  const x = (index: number) => left + (centered ? index + 0.5 : index) * band;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - TOP);
  const every = labelStep(labels, right - left);
  // Nicht am Rand beginnen: Die erste Beschriftung ragte sonst in die zweite.
  const labelStart = every > 1 ? Math.floor(every / 2) : 0;
  const labelled = quiet
    ? spread(count, Math.floor(width / QUIET_LABEL_WIDTH))
    : labels
        .map((_, i) => i)
        .filter((i) => i % every === labelStart)
        // Bei Tageswerten fallen zwei Stellen leicht in denselben Monat.
        .filter((i, n, all) => n === 0 || labels[i] !== labels[all[n - 1]]);
  /** Am Rand nach innen ausgerichtet, sonst wäre die Beschriftung abgeschnitten. */
  const anchor = (i: number) => (centered || (every > 1 && !quiet) ? "middle" : i === 0 ? "start" : i === count - 1 ? "end" : "middle");
  // Ein kürzeres Diagramm darf keinen Datenpunkt markieren, den es nicht mehr gibt.
  const shown = active !== null && active < count ? active : null;

  function locate(event: { clientX: number; currentTarget: SVGSVGElement }): { index: number; side: number } {
    const position = (event.clientX - event.currentTarget.getBoundingClientRect().left - left) / band;
    const index = Math.min(count - 1, Math.max(0, centered ? Math.floor(position) : Math.round(position)));
    return { index, side: position - index + (centered ? 0 : 0.5) };
  }

  function handleKey(event: KeyboardEvent) {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Escape") setActive(null);
    if (event.key === "Enter" && shown !== null) onSelect?.(shown, null);
    if (!direction) return;
    event.preventDefault();
    setActive((current) => Math.min(count - 1, Math.max(0, (current ?? count - 1) + (current === null ? 0 : direction))));
  }

  return (
    <div>
      {legend && legend.length > 1 && <Legend items={legend} />}
      <div ref={ref} className="relative" style={{ height }}>
        {width > 0 && count > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            className={cn("block touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40", onSelect && "cursor-pointer")}
            onPointerMove={(event) => setActive(locate(event).index)}
            onClick={(event) => {
              const { index, side } = locate(event);
              onSelect?.(index, side);
            }}
            onPointerLeave={() => setActive(null)}
            onBlur={() => setActive(null)}
            onKeyDown={handleKey}
          >
            {ticks.map((tick, i) => (
              <g key={tick}>
                <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} stroke="rgb(var(--line))" strokeWidth={1} strokeDasharray={tick === 0 ? undefined : "2 4"} />
                <text x={width} y={y(tick)} dy="0.32em" textAnchor="end" className="num fill-subtle text-[11px]">
                  {tickTexts[i]}
                </text>
              </g>
            ))}
            {labelled.map((i) => (
              <text key={i} x={x(i)} y={height - 6} textAnchor={anchor(i)} className={cn("fill-subtle", quiet ? "text-[12px]" : "text-[11px]")}>
                {labels[i]}
              </text>
            ))}
            {children({ x, y, band, left, right, top: TOP, bottom, active: shown })}
          </svg>
        )}
        {shown !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10"
            style={x(shown) > width / 2 ? { right: width - x(shown) + 12 } : { left: x(shown) + 12 }}
            aria-live="polite"
          >
            <TooltipCard title={titles?.[shown] ?? labels[shown]} rows={tooltip(shown)} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Höchstens so viele Stellen, gleichmäßig verteilt, die erste und letzte immer dabei. */
function spread(count: number, wanted: number): number[] {
  const steps = Math.min(count, Math.max(2, Math.min(7, wanted))) - 1;
  if (steps < 1) return count > 0 ? [0] : [];
  return Array.from({ length: steps + 1 }, (_, i) => Math.round((i * (count - 1)) / steps));
}

function bounds(values: number[], zeroBased: boolean): number[] {
  // Kein Math.min(...values): Bei sehr vielen Werten sprengt das die Argumentliste.
  const start: [number, number] = zeroBased ? [0, 0] : [values[0], values[0]];
  return values.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)] as [number, number], start);
}
