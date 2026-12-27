import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CategoryIcon } from "@/components/CategoryIcon";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { groupCategories, translateCategoryName, useCategories } from "@/hooks/useCategories";
import { matchCategory } from "@/lib/categorySearch";
import { cn } from "@/lib/utils";

interface CategorySelectProps {
  value: number | null;
  onChange: (categoryId: number | null) => void;
  placeholder?: string;
  allowNone?: boolean;
  /** Ist der Betrag bekannt, stehen passende Kategorien (Einnahme oder Ausgabe) oben. */
  amountCents?: number;
  disabled?: boolean;
  /** Name der Auswahl, wenn mehrere ohne sichtbare Beschriftung untereinander stehen */
  label?: string;
}

export function CategorySelect({ value, onChange, placeholder, allowNone = true, amountCents, disabled, label }: CategorySelectProps) {
  const { t } = useTranslation("app");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { data: categories } = useCategories();
  const direction = amountCents === undefined ? null : amountCents > 0 ? "einnahme" : "ausgabe";
  const fits = (parent: { direction: string }) => direction === null || parent.direction === direction;
  // „Unkategorisiert“ ist keine Wahl, sondern der Zustand ohne Kategorie.
  const groups = groupCategories((categories ?? []).filter((c) => c.is_system === 0)).sort((a, b) => Number(fits(b.parent)) - Number(fits(a.parent)) || a.parent.sort_order - b.parent.sort_order);
  const options = new Map(groups.flatMap(({ parent, options }) => options.map((option) => [option.category.id, { ...option, fits: fits(parent) }])));
  const selected = value === null ? undefined : options.get(value);

  function find(id: number, query: string) {
    const option = options.get(id);
    return option && query.trim() ? matchCategory(option.category, translateCategoryName(option.category), option.label, query) : null;
  }

  /** Zu einem Zahlungseingang passt bei „Aktien“ eher die Dividende als der Kauf. */
  const score = (id: string, query: string) => (query.trim() ? (find(Number(id), query)?.score ?? 0) * (options.get(Number(id))?.fits ? 1 : 0.5) : 1);
  const synonym = (id: number) => find(id, search)?.synonym;

  function toggle(next: boolean) {
    setOpen(next);
    setSearch("");
  }

  function choose(id: number | null) {
    onChange(id);
    toggle(false);
  }

  return (
    <Popover open={!disabled && open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} aria-label={label} disabled={disabled} className="w-full justify-between gap-2 font-normal">
          <span className={cn("flex min-w-0 items-center gap-2", !selected && "text-subtle")}>
            {selected && <CategoryIcon categoryId={selected.category.id} categories={categories} className="size-5 rounded-md [&>svg]:size-3" />}
            <span className="truncate">{selected?.label ?? placeholder ?? t(allowNone ? "categorySelect.none" : "categorySelect.choose")}</span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto min-w-[280px] max-w-[360px] p-0" align="start">
        <Command filter={score}>
          <CommandInput placeholder={t("common.search")} value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[300px] overflow-y-auto" onWheel={(e) => e.stopPropagation()}>
            <CommandEmpty>{t("categorySelect.empty")}</CommandEmpty>
            {allowNone && !search.trim() && (
              <CommandGroup>
                <CommandItem value={t("categorySelect.none")} onSelect={() => choose(null)}>
                  <span className="flex-1">{t("categorySelect.none")}</span>
                  {value === null && <Check className="size-4" />}
                </CommandItem>
              </CommandGroup>
            )}
            {groups.map(({ parent, options }) => (
              <CommandGroup key={parent.id} className={cn(!fits(parent) && "opacity-60")}>
                {options.map(({ category }) => (
                  <CommandItem key={category.id} value={String(category.id)} onSelect={() => choose(category.id)} className={cn(category.id !== parent.id && "pl-10")}>
                    {category.id === parent.id && <CategoryIcon categoryId={category.id} categories={categories} className="size-6 rounded-[7px] [&>svg]:size-3.5" />}
                    <span className={cn("flex-1", category.id === parent.id && "font-medium")}>{translateCategoryName(category)}</span>
                    {synonym(category.id) && <span className="shrink-0 text-xs text-subtle">{synonym(category.id)}</span>}
                    {value === category.id && <Check className="size-4" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
