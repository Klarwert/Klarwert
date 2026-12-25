import { useState, type KeyboardEvent } from "react";
import { formatEur, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useElementWidth } from "@/hooks/useElementWidth";
import { chartColor, slotColor, type ChartColor } from "./colors";

export interface FlowItem {
  key: string;
  label: string;
  cents: number;
  color?: ChartColor;
  onClick?: () => void;
}

interface FlowChartProps {
  /** Woher das Geld kommt */
  sources: FlowItem[];
  /** Wohin es fließt */
  targets: FlowItem[];
  centerLabel: string;
  label: string;
  /** Im Vollbild: so hoch wie angegeben, mit größerer Schrift und längeren Namen */
  height?: number;
}

interface Row extends FlowItem {
  id: string;
  size: number;
  color: ChartColor;
  /** Oberkante an der Mitte und am äußeren Ende */
  inner: number;
  outer: number;
}

const NODE = 8;
const GAP = 12;
const MIN_ROW = 20;
/** Darunter passen Quellen und Ziele nicht nebeneinander, dann zeigt das Diagramm nur die Ziele. */
const WIDE = 620;

function layout(side: string, items: FlowItem[], scale: number, fallback: (index: number) => ChartColor): { rows: Row[]; height: number } {
  let inner = 0;
  let outer = 0;
  const rows = items.map((item, i) => {
    const size = item.cents * scale;
    const row = { ...item, id: `${side}-${item.key}`, size, color: item.color ?? fallback(i), inner, outer: outer + (Math.max(size, MIN_ROW) - size) / 2 };
    inner += size;
    outer += Math.max(size, MIN_ROW) + GAP;
    return row;
  });
  return { rows, height: Math.max(0, outer - GAP) };
}

/** Größter Maßstab, bei dem alle Pfade in die Höhe passen. Kleine Beträge brauchen mehr Platz, als ihnen zusteht. */
function fittingScale(items: FlowItem[], height: number): number {
  let space = height - (items.length - 1) * GAP;
  let rest = items.map((item) => item.cents);
  for (;;) {
    const scale = space / rest.reduce((sum, cents) => sum + cents, 0);
    const large = rest.filter((cents) => cents * scale >= MIN_ROW);
    if (large.length === rest.length || large.length === 0) return scale;
    space -= (rest.length - large.length) * MIN_ROW;
    rest = large;
  }
}

function ribbon(x0: number, y0: number, x1: number, y1: number, size: number): string {
  const middle = (x0 + x1) / 2;
  return `M${x0},${y0}C${middle},${y0} ${middle},${y1} ${x1},${y1}V${y1 + size}C${middle},${y1 + size} ${middle},${y0 + size} ${x0},${y0 + size}Z`;
}

/** Geldfluss: links die Einnahmen, rechts die Verwendung, die Breite entspricht dem Betrag. Jeder Pfad ist anklickbar. */
export function FlowChart({ sources, targets, centerLabel, label, height: wanted }: FlowChartProps) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<string | null>(null);
  const out = targets.filter((t) => t.cents > 0);
  const into = sources.filter((s) => s.cents > 0);
  const total = out.reduce((sum, t) => sum + t.cents, 0);
  if (total <= 0) return null;

  const showSources = width >= WIDE && into.length > 0;
  const large = wanted !== undefined;
  const labelWidth = large ? 320 : 210;
  const textSize = large ? "text-[15px]" : "text-xs";
  const shorten = (name: string) => (name.length > (large ? 28 : 17) ? `${name.slice(0, large ? 27 : 16)}…` : name);
  const sides = showSources ? [out, into] : [out];
  const smallest = Math.max(200, ...sides.map((items) => items.length * 32)) / total;
  const scale = large ? Math.max(smallest, Math.min(...sides.map((items) => fittingScale(items, wanted)))) : smallest;
  const right = layout("out", out, scale, slotColor);
  const left = layout("in", showSources ? into : [], scale, () => "subtle");
  const trunk = total * scale;
  const height = Math.max(right.height, left.height, trunk);
  const trunkTop = (height - trunk) / 2;
  const end = Math.max(120, width - labelWidth);
  const center = showSources ? Math.round(end * 0.42) : 0;

  function draw(row: Row, side: "in" | "out") {
    const outerTop = row.outer + (height - (side === "in" ? left : right).height) / 2;
    const innerTop = trunkTop + row.inner;
    const isIn = side === "in";
    const share = formatPercent(row.cents / total, { digits: 0 });
    const amount = formatEur(row.cents);
    const highlighted = active === row.id;
    return (
      <g
        key={row.id}
        className={cn("outline-none transition-opacity duration-200 [&:focus-visible>path]:stroke-ring", row.onClick && "cursor-pointer")}
        opacity={active !== null && !highlighted ? 0.3 : 1}
        onPointerEnter={() => setActive(row.id)}
        {...(row.onClick && {
          role: "button",
          tabIndex: 0,
          "aria-label": `${row.label}: ${amount}, ${share}`,
          onClick: row.onClick,
          onFocus: () => setActive(row.id),
          onBlur: () => setActive(null),
          onKeyDown: (event: KeyboardEvent) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            row.onClick?.();
          },
        })}
      >
        <path
          d={isIn ? ribbon(NODE, outerTop, center, innerTop, row.size) : ribbon(center + NODE, innerTop, end, outerTop, row.size)}
          fill={chartColor(row.color)}
          opacity={highlighted ? 0.42 : 0.2}
          className="transition-opacity duration-200"
        />
        <rect x={isIn ? 0 : end} y={outerTop} width={NODE} height={Math.max(2, row.size)} rx={Math.min(4, row.size / 2)} fill={chartColor(row.color)} />
        {/* Unsichtbare Fläche: Auch schmale Pfade lassen sich so treffen. */}
        <rect x={isIn ? 0 : end} y={outerTop + row.size / 2 - Math.max(row.size, MIN_ROW) / 2} width={isIn ? center / 2 : labelWidth} height={Math.max(row.size, MIN_ROW)} fill="transparent" />
        {isIn ? (
          <text x={NODE + 10} y={outerTop + row.size / 2} dy="0.32em" className={cn("fill-ink", textSize)}>
            {shorten(row.label)}
            <tspan dx={8} className="num fill-subtle">
              {highlighted ? share : amount}
            </tspan>
          </text>
        ) : (
          <>
            <text x={end + NODE + 10} y={outerTop + row.size / 2} dy="0.32em" className={cn("fill-ink", textSize)}>
              {shorten(row.label)}
            </text>
            <text x={width} y={outerTop + row.size / 2} dy="0.32em" textAnchor="end" className={cn("num fill-subtle", textSize)}>
              {highlighted ? share : amount}
            </text>
          </>
        )}
        <title>{`${row.label}: ${amount}`}</title>
      </g>
    );
  }

  return (
    <div ref={ref} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={label} onPointerLeave={() => setActive(null)}>
          {left.rows.map((row) => draw(row, "in"))}
          {right.rows.map((row) => draw(row, "out"))}
          <rect x={center} y={trunkTop} width={NODE} height={trunk} rx={4} fill="rgb(var(--ink))" />
          <g className="pointer-events-none">
            <text x={center + NODE + 10} y={trunkTop + 16} className={cn("fill-ink font-medium", textSize)}>
              {centerLabel}
            </text>
            <text x={center + NODE + 10} y={trunkTop + (large ? 36 : 32)} className={cn("num fill-subtle", textSize)}>
              {formatEur(total)}
            </text>
          </g>
        </svg>
      )}
    </div>
  );
}
