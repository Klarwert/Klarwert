import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CategoryIcon } from "@/components/CategoryIcon";
import { Button } from "@/components/ui/button";
import type { Category } from "@/db/types";
import { translateCategoryName } from "@/hooks/useCategories";
import { showErrorToast } from "@/lib/errorToast";
import { findMerchantDuplicates, keepBoth, mergeDuplicates, type MerchantDuplicate } from "@/lib/merchantDuplicates";

const VISIBLE = 4;

/** Eigene Händler, die es mitgeliefert schon gibt. Ein Klick führt sie zusammen. */
export function DuplicateMerchants({ categories }: { categories: Category[] }) {
  const { t } = useTranslation("kategorien");
  const queryClient = useQueryClient();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data: duplicates = [] } = useQuery({ queryKey: ["merchants", "duplicates"], queryFn: findMerchantDuplicates });
  if (duplicates.length === 0) return null;

  // Wo sich die Kategorie ändert, soll niemand aus Versehen zustimmen.
  const harmless = duplicates.filter((d) => !d.changesCategory);

  async function merge(chosen: MerchantDuplicate[]) {
    setBusy(true);
    try {
      const count = await mergeDuplicates(chosen);
      await queryClient.invalidateQueries();
      toast.success(count === 1 ? t("merchants.duplicates.merged", { name: chosen[0].name }) : t("merchants.duplicates.mergedAll", { count }));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  const detail = ({ bookings, categoryId, changesCategory }: MerchantDuplicate) => {
    const category = categories.find((c) => c.id === categoryId);
    const name = category ? translateCategoryName(category) : t("merchants.noParent");
    return [bookings > 0 && t("tags.bookings", { count: bookings }), changesCategory ? t("merchants.duplicates.newCategory", { category: name }) : name].filter(Boolean).join(" · ");
  };

  return (
    <section className="card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium text-ink">{t("merchants.duplicates.title")}</h2>
          <p className="mt-0.5 text-sm text-subtle">{t("merchants.duplicates.hint")}</p>
        </div>
        {harmless.length > 1 && (
          <Button size="sm" disabled={busy} onClick={() => void merge(harmless)}>
            {t("merchants.duplicates.mergeAll", { count: harmless.length })}
          </Button>
        )}
      </div>
      <ul className="mt-2 divide-y divide-border/60">
        {duplicates.slice(0, all ? undefined : VISIBLE).map((duplicate) => (
          <li key={duplicate.source.id} className="flex items-center gap-3 py-2">
            <CategoryIcon categoryId={duplicate.categoryId} categories={categories} className="size-7 rounded-[8px]" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm">
                <span className="truncate text-subtle">{duplicate.source.display_name}</span>
                <ArrowRight className="size-3.5 shrink-0 text-subtle" aria-label={t("merchants.duplicates.becomes")} />
                <span className="truncate text-ink">{duplicate.name}</span>
              </p>
              <p className="truncate text-xs text-subtle">{detail(duplicate)}</p>
            </div>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void merge([duplicate])}>
              {t("merchants.duplicates.merge")}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={busy}
              aria-label={t("merchants.duplicates.keepBoth")}
              title={t("merchants.duplicates.keepBoth")}
              onClick={() => void keepBoth(duplicate).then(() => queryClient.invalidateQueries({ queryKey: ["merchants", "duplicates"] }))}
            >
              <X className="size-4 text-subtle" />
            </Button>
          </li>
        ))}
      </ul>
      {!all && duplicates.length > VISIBLE && (
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setAll(true)}>
          {t("merchants.showAll", { count: duplicates.length })}
        </Button>
      )}
    </section>
  );
}
