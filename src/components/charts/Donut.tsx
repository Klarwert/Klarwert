import { useState } from "react";
import { formatEur, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";
import { chartColor, slotColor, type ChartColor } from "./colors";

export interface DonutItem {
  key: string;
  label: string;
  cents: number;
  color?: ChartColor;
  onClick?: () => void;
}

const SIZE = 184;
const STROKE = 15;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 3;

/** Aufteilung eines Ganzen. Name, Betrag und Anteil stehen daneben, die Farbe ist nie die einzige Information. */
export function Donut({ items, centerLabel, className, selected = null }: { items: DonutItem[]; centerLabel: string; className?: string; /** Danach ist gerade gefiltert */ selected?: string | null }) {
  const [hovered, setActive] = useState<string | null>(null);
  const active = hovered ?? selected;
  const total = items.reduce((sum, i) => sum + Math.max(0, i.cents), 0);
  if (total <= 0) return null;

  let offset = 0;
  const arcs = items
    .filter((i) => i.cents > 0)
    .map((item, index) => {
      const share = item.cents / total;
      const arc = { ...item, share, color: item.color ?? slotColor(index), start: offset };
      offset += share * LENGTH;
      return arc;
    });
  const focus = arcs.find((a) => a.key === active);

  return (
    <div className={cn("flex flex-wrap items-center gap-x-8 gap-y-5", className)}>
      <div className="relative mx-auto shrink-0" style={{ width: SIZE, height: SIZE }}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="-rotate-90" aria-hidden="true">
          {arcs.map((arc) => {
            const length = Math.max(1.5, arc.share * LENGTH - (arcs.length > 1 ? GAP : 0));
            return (
              <circle
                key={arc.key}
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke={chartColor(arc.color)}
                strokeWidth={STROKE}
                strokeDasharray={`${length} ${LENGTH - length}`}
                strokeDashoffset={-arc.start}
                opacity={active === null || active === arc.key ? 1 : 0.3}
                className={cn("transition-opacity duration-200", arc.onClick && "cursor-pointer")}
                onClick={arc.onClick}
                onPointerEnter={() => setActive(arc.key)}
                onPointerLeave={() => setActive(null)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-7 text-center">
          <span className="max-w-full truncate text-xs text-subtle">{focus ? focus.label : centerLabel}</span>
          <span className="num text-[19px] font-bold tracking-[-0.03em] text-ink">{focus ? formatPercent(focus.share, { digits: 1 }) : formatEur(total)}</span>
        </div>
      </div>
      <ul className="min-w-[200px] flex-1 space-y-0.5">
        {arcs.map((arc) => {
          const content = (
            <>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: chartColor(arc.color) }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-left text-ink">{arc.label}</span>
              <span className="num shrink-0 text-ink">{formatEur(arc.cents)}</span>
              <span className="num w-11 shrink-0 text-right text-subtle">{formatPercent(arc.share, { digits: 0 })}</span>
            </>
          );
          const style = cn("flex w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-sm transition-colors", active === arc.key && "bg-fill");
          return (
            <li key={arc.key} onPointerEnter={() => setActive(arc.key)} onPointerLeave={() => setActive(null)}>
              {arc.onClick ? (
                <button type="button" aria-pressed={selected === null ? undefined : selected === arc.key} className={cn(style, "hover:bg-fill")} onClick={arc.onClick}>
                  {content}
                </button>
              ) : (
                <div className={style}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
