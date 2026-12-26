import type { Category } from "@/db/types";
import { categoryIcon } from "@/lib/categoryStyle";
import { cn } from "@/lib/utils";

const NO_COLOR = "#7c8a8e";

/** Symbol der Hauptkategorie auf ihrer Farbe. Eine Unterkategorie zeigt das ihrer Hauptkategorie. */
export function CategoryIcon({ categoryId, categories, className }: { categoryId: number | null; categories: Category[] | undefined; className?: string }) {
  const category = categories?.find((c) => c.id === categoryId);
  const main = category?.parent_id ? categories?.find((c) => c.id === category.parent_id) : category;
  const Icon = categoryIcon(category?.icon ?? main?.icon ?? (category ? null : "circle-help"));
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white", className)} style={{ backgroundColor: main?.color ?? category?.color ?? NO_COLOR }} aria-hidden="true">
      <Icon className="size-4" strokeWidth={1.9} />
    </span>
  );
}
