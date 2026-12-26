import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CategoryIcon } from "@/components/CategoryIcon";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { listCategories, setCategoryHidden } from "@/db/repositories/categories";
import type { Category } from "@/db/types";
import { translateCategoryName } from "@/hooks/useCategories";
import { cn } from "@/lib/utils";

/** Kategorien ein- und ausblenden. Auch ausgeblendete stehen hier, sonst bekäme man sie nie zurück. */
export function CategoryVisibilityDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("kategorien");
  const queryClient = useQueryClient();
  const { data: categories = [] } = useQuery({ queryKey: ["categories", "with-hidden"], queryFn: () => listCategories(true), enabled: open });
  const changeable = categories.filter((c) => c.is_system === 0);

  const row = (category: Category, isChild: boolean) => (
    <label key={category.id} className={cn("flex items-center gap-3 py-1.5 text-sm", isChild ? "pl-11 text-subtle" : "font-medium text-ink")}>
      {!isChild && <CategoryIcon categoryId={category.id} categories={categories} />}
      <span className="min-w-0 flex-1 truncate">{translateCategoryName(category)}</span>
      <Switch
        checked={category.is_hidden === 0}
        onCheckedChange={(visible) => void setCategoryHidden(category.id, !visible).then(() => queryClient.invalidateQueries({ queryKey: ["categories"] }))}
      />
    </label>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-[430px] overflow-y-auto sm:max-w-[430px]">
        <SheetHeader>
          <SheetTitle>{t("categories.visibility")}</SheetTitle>
          <SheetDescription>{t("categories.visibilityHint")}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          {categories
            .filter((c) => c.parent_id === null)
            .map((main) => (
              <div key={main.id}>
                {main.is_system === 0 && row(main, false)}
                {changeable.filter((c) => c.parent_id === main.id).map((child) => row(child, true))}
              </div>
            ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
