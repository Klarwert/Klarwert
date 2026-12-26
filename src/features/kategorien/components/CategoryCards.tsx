import { useTranslation } from "react-i18next";
import { CategoryIcon } from "@/components/CategoryIcon";
import type { Category } from "@/db/types";
import { translateCategoryName } from "@/hooks/useCategories";
import { formatEur } from "@/lib/money";

interface CategoryCardsProps {
  /** Alle Kategorien, für Symbol und Farbe */
  categories: Category[];
  /** Je Hauptkategorie eine Karte mit den Unterkategorien, die gezeigt werden sollen */
  groups: { main: Category; children: Category[] }[];
  sums: Map<number, number>;
  /** Buchungen dieses Jahres ohne Kategorie */
  openCount: number;
  onSelect: (category: Category) => void;
}

/** Je Hauptkategorie eine Karte: oben steht, wofür Geld floss, darunter klein, was es sonst noch gibt. */
export function CategoryCards({ categories, groups, sums, openCount, onSelect }: CategoryCardsProps) {
  const { t } = useTranslation("kategorien");
  return (
    <div className="gap-4 sm:columns-2 xl:columns-3">
      {groups.map(({ main, children }) => {
        const sumOf = (category: Category) => sums.get(category.id) ?? 0;
        const total = categories.filter((c) => c.parent_id === main.id).reduce((sum, c) => sum + sumOf(c), sumOf(main));
        const used = children.filter((c) => sumOf(c) !== 0).sort((a, b) => Math.abs(sumOf(b)) - Math.abs(sumOf(a)));
        const unused = children.filter((c) => sumOf(c) === 0);
        const largest = Math.max(1, ...used.map((c) => Math.abs(sumOf(c))));
        return (
          <section key={main.id} className="card mb-4 break-inside-avoid px-5 py-4">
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
            {unused.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("categories.unused")}>
                {unused.map((category) => (
                  <li key={category.id}>
                    <button type="button" onClick={() => onSelect(category)} className="rounded-pill bg-fill/60 px-2.5 py-1 text-xs text-subtle transition-colors hover:bg-fill hover:text-ink">
                      {translateCategoryName(category)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
