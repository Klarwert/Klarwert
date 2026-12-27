import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { CategoryIcon } from "@/components/CategoryIcon";
import type { Category } from "@/db/types";
import { translateCategoryName } from "@/hooks/useCategories";
import { formatEur } from "@/lib/money";
import { cn } from "@/lib/utils";

interface CategoryCardsProps {
  /** Alle Kategorien, für Symbol und Farbe */
  categories: Category[];
  /** Je Hauptkategorie eine Karte mit den Unterkategorien, die gezeigt werden sollen */
  groups: { main: Category; children: Category[] }[];
  sums: Map<number, number>;
  /** Buchungen dieses Jahres ohne Kategorie */
  openCount: number;
  /** Mitgelieferte Unterkategorien ohne Buchungen einklappen. Bei einer Suche steht alles da, was passt. */
  collapseUnused: boolean;
  onSelect: (category: Category) => void;
}

/** Zwei Spalten ab `sm`, drei ab `xl` */
const COLUMN_WIDTHS = ["(min-width: 640px)", "(min-width: 1280px)"];

const columnCount = () => 1 + COLUMN_WIDTHS.filter((width) => window.matchMedia?.(width).matches).length;

function onColumnChange(onChange: () => void): () => void {
  const queries = COLUMN_WIDTHS.map((width) => window.matchMedia?.(width));
  queries.forEach((query) => query?.addEventListener("change", onChange));
  return () => queries.forEach((query) => query?.removeEventListener("change", onChange));
}

/**
 * Verteilt die Karten der Reihe nach auf die jeweils kürzeste Spalte. Geschätzt wird die eingeklappte Höhe,
 * deshalb bleibt beim Ausklappen jede Karte in ihrer Spalte. CSS-Spalten würden sie neu verteilen.
 */
export function intoColumns<T>(items: T[], heightOf: (item: T) => number, count: number): T[][] {
  const columns = Array.from({ length: count }, () => ({ items: [] as T[], height: 0 }));
  for (const item of items) {
    const shortest = columns.reduce((best, column) => (column.height < best.height ? column : best));
    shortest.items.push(item);
    shortest.height += heightOf(item);
  }
  return columns.map((column) => column.items);
}

/** Je Hauptkategorie eine Karte: oben steht, wofür Geld floss, darunter klein, was es sonst noch gibt. */
export function CategoryCards({ groups, ...shared }: CategoryCardsProps) {
  const count = useSyncExternalStore(onColumnChange, columnCount);
  const { sums, collapseUnused } = shared;
  // Pixel, grob: Karte mit Kopf und Abstand, je Zeile mit Balken, je Reihe kleiner Felder
  const heightOf = ({ children }: CategoryCardsProps["groups"][number]) => {
    const used = children.filter((c) => (sums.get(c.id) ?? 0) !== 0).length;
    return 120 + used * 42 + (collapseUnused ? 0 : Math.ceil((children.length - used) / 2) * 30);
  };
  return (
    <div className="flex items-start gap-4">
      {intoColumns(groups, heightOf, count).map((column, index) => (
        <div key={index} className="min-w-0 flex-1 space-y-4">
          {column.map((group) => (
            <CategoryCard key={group.main.id} {...group} {...shared} />
          ))}
        </div>
      ))}
    </div>
  );
}

function CategoryCard({ main, children, categories, sums, openCount, collapseUnused, onSelect }: Omit<CategoryCardsProps, "groups"> & CategoryCardsProps["groups"][number]) {
  const { t } = useTranslation("kategorien");
  const [expanded, setExpanded] = useState(false);
  const sumOf = (category: Category) => sums.get(category.id) ?? 0;
  const total = categories.filter((c) => c.parent_id === main.id).reduce((sum, c) => sum + sumOf(c), sumOf(main));
  const used = children.filter((c) => sumOf(c) !== 0).sort((a, b) => Math.abs(sumOf(b)) - Math.abs(sumOf(a)));
  const unused = children.filter((c) => sumOf(c) === 0);
  const largest = Math.max(1, ...used.map((c) => Math.abs(sumOf(c))));

  // Selbst angelegte Kategorien bleiben immer sichtbar, und für eine einzige lohnt sich das Einklappen nicht.
  const templates = unused.filter((c) => c.is_template === 1);
  const collapsible = collapseUnused && templates.length > 1;
  const pills = collapsible && !expanded ? unused.filter((c) => c.is_template === 0) : unused;
  const nothingElse = used.length === 0 && pills.length === 0;

  return (
    <section className="card px-5 py-4">
      <button type="button" onClick={() => onSelect(main)} className="row-link flex items-center gap-3 text-left">
        <CategoryIcon categoryId={main.id} categories={categories} className="size-9" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{translateCategoryName(main)}</span>
        <span className={total === 0 ? "num text-sm text-subtle/60" : "num text-sm font-medium text-ink"}>{total === 0 ? "–" : formatEur(total)}</span>
      </button>
      {main.is_system === 1 && <p className="mt-1 text-sm text-subtle">{openCount > 0 ? t("categories.open", { count: openCount }) : t("categories.allAssigned")}</p>}
      {used.length > 0 && (
        <ul className="mt-1">
          {used.map((category) => (
            <li key={category.id}>
              <button type="button" onClick={() => onSelect(category)} className="row-link block text-left">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate text-ink">{translateCategoryName(category)}</span>
                  <span className="num shrink-0 text-subtle">{formatEur(sumOf(category))}</span>
                </span>
                <span className="mt-1.5 block h-1 rounded-full bg-fill" aria-hidden="true">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (Math.abs(sumOf(category)) / largest) * 100)}%`, backgroundColor: main.color }} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {pills.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("categories.unused")}>
          {pills.map((category) => (
            <li key={category.id}>
              <button type="button" onClick={() => onSelect(category)} className="rounded-pill bg-fill/60 px-2.5 py-1 text-xs text-subtle transition-colors hover:bg-fill hover:text-ink">
                {translateCategoryName(category)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {collapsible && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-2 flex items-center gap-1 rounded-control text-xs text-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {expanded ? t("categories.less") : t(nothingElse ? "categories.subcategories" : "categories.more", { count: templates.length })}
          <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
