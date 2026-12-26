import { Fragment, useState, type ReactNode } from "react";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight, GripVertical, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Breite einer Karte. Bleibt in einer Zeile Platz, füllen ihn die Karten auf. */
const SIZES = { full: "basis-full", half: "basis-[420px]", third: "basis-[280px]" } as const;

export interface Widget<K extends string> {
  key: K;
  title: string;
  size: keyof typeof SIZES;
  /** Richtet sich nach dem gewählten Zeitraum */
  period?: boolean;
  content: ReactNode;
}

interface WidgetGridProps<K extends string> {
  /** Sichtbare Karten in ihrer Reihenfolge */
  widgets: Widget<K>[];
  hidden: Widget<K>[];
  /** Steht vor der ersten Karte, die sich nach dem Zeitraum richtet. */
  periodSwitcher: ReactNode;
  editing: boolean;
  onMove: (item: K, target: K) => void;
  onToggle: (key: K) => void;
}

export function WidgetGrid<K extends string>({ widgets, hidden, periodSwitcher, editing, onMove, onToggle }: WidgetGridProps<K>) {
  return editing ? <EditableGrid {...{ widgets, hidden, onMove, onToggle }} /> : <PlainGrid widgets={widgets} periodSwitcher={periodSwitcher} />;
}

function PlainGrid<K extends string>({ widgets, periodSwitcher }: Pick<WidgetGridProps<K>, "widgets" | "periodSwitcher">) {
  const firstWithPeriod = widgets.find((widget) => widget.period)?.key;
  return (
    <div className="flex flex-wrap gap-4">
      {widgets.map(({ key, size, content }) => (
        <Fragment key={key}>
          {key === firstWithPeriod && <div className="basis-full py-2">{periodSwitcher}</div>}
          {/* Manche Karten zeigen nichts, wenn es nichts zu zeigen gibt. */}
          <div className={cn("min-w-0 grow empty:hidden [&>*]:h-full [&>*]:w-full", SIZES[size])}>{content}</div>
        </Fragment>
      ))}
    </div>
  );
}

/** Karten verkleinert, zum Ziehen, Verschieben mit Pfeilen und Ausblenden */
function EditableGrid<K extends string>({ widgets, hidden, onMove, onToggle }: Pick<WidgetGridProps<K>, "widgets" | "hidden" | "onMove" | "onToggle">) {
  const { t } = useTranslation("uebersicht");
  const [dragged, setDragged] = useState<K | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));

  function drop({ active, over }: DragEndEvent) {
    setDragged(null);
    if (over && over.id !== active.id) onMove(active.id as K, over.id as K);
  }

  return (
    <div className="space-y-6">
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setDragged(e.active.id as K)} onDragCancel={() => setDragged(null)} onDragEnd={drop}>
        <ul className="flex flex-wrap gap-4">
          {widgets.map((widget, i) => (
            <Tile
              key={widget.key}
              widget={widget}
              // Die Linie zeigt, auf welcher Seite die gezogene Karte landet.
              dropSide={dragged !== null && widgets.findIndex((w) => w.key === dragged) < i ? "after" : "before"}
              onBefore={i > 0 ? () => onMove(widget.key, widgets[i - 1].key) : undefined}
              onAfter={i < widgets.length - 1 ? () => onMove(widget.key, widgets[i + 1].key) : undefined}
              onHide={() => onToggle(widget.key)}
            />
          ))}
        </ul>
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div className="flex w-[260px] cursor-grabbing items-center gap-2 rounded-card bg-raised px-4 py-3 text-sm font-medium text-ink shadow-raised">
              <GripVertical className="size-4 text-subtle" />
              {widgets.find((w) => w.key === dragged)?.title}
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {hidden.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-ink">{t("customize.hidden")}</h2>
          <ul className="flex flex-wrap gap-2">
            {hidden.map((widget) => (
              <li key={widget.key}>
                <button type="button" onClick={() => onToggle(widget.key)} className="inline-flex items-center gap-1.5 rounded-pill bg-fill px-3 py-1.5 text-sm text-ink transition-colors hover:bg-accent">
                  <Plus className="size-3.5 text-brand" aria-hidden="true" />
                  {widget.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

interface TileProps<K extends string> {
  widget: Widget<K>;
  dropSide: "before" | "after";
  onBefore?: () => void;
  onAfter?: () => void;
  onHide: () => void;
}

function Tile<K extends string>({ widget: { key, title, size, content }, dropSide, onBefore, onAfter, onHide }: TileProps<K>) {
  const { t } = useTranslation("uebersicht");
  const { setNodeRef: setDragRef, attributes, listeners, isDragging } = useDraggable({ id: key });
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: key });
  const line = size === "full" ? (dropSide === "before" ? "-top-[9px] inset-x-0 h-0.5" : "-bottom-[9px] inset-x-0 h-0.5") : dropSide === "before" ? "-left-[9px] inset-y-0 w-0.5" : "-right-[9px] inset-y-0 w-0.5";
  return (
    <li ref={setDropRef} className={cn("relative min-w-0 grow", SIZES[size], isDragging && "opacity-40")}>
      {isOver && !isDragging && <span className={cn("absolute rounded-full bg-brand", line)} aria-hidden="true" />}
      <div className="overflow-hidden rounded-card border border-dashed border-border bg-surface">
        <div className="flex items-center gap-1 border-b border-border/60 py-1.5 pl-2 pr-1.5">
          <button
            ref={setDragRef}
            type="button"
            {...attributes}
            {...listeners}
            className="flex min-w-0 flex-1 cursor-grab touch-none items-center gap-2 rounded-control px-1.5 py-1.5 text-left text-sm font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <GripVertical className="size-4 shrink-0 text-subtle" aria-hidden="true" />
            <span className="truncate">{title}</span>
          </button>
          <Button size="icon" variant="ghost" className="size-8" disabled={!onBefore} onClick={onBefore} aria-label={t("customize.moveBefore", { title })}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button size="icon" variant="ghost" className="size-8" disabled={!onAfter} onClick={onAfter} aria-label={t("customize.moveAfter", { title })}>
            <ChevronRight className="size-4" />
          </Button>
          <Button size="icon" variant="ghost" className="size-8" onClick={onHide} aria-label={t("customize.hide", { title })}>
            <X className="size-4" />
          </Button>
        </div>
        {/* Nur zum Wiedererkennen: Hier lässt sich nichts anklicken. */}
        <div className="pointer-events-none h-28 overflow-hidden opacity-50 [mask-image:linear-gradient(black,transparent)]" aria-hidden="true" ref={(node) => node?.setAttribute("inert", "")}>
          {content}
        </div>
      </div>
    </li>
  );
}
