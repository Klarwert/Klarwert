import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CategoryIcon } from "@/components/CategoryIcon";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { groupCategories, translateCategoryName, useCategories } from "@/hooks/useCategories";
import { cn } from "@/lib/utils";

interface CategorySelectProps {
  value: number | null;
  onChange: (categoryId: number | null) => void;
  placeholder?: string;
  allowNone?: boolean;
  /** Ist der Betrag bekannt, stehen passende Kategorien (Einnahme oder Ausgabe) oben. */
  amountCents?: number;
  disabled?: boolean;
}

export function CategorySelect({ value, onChange, placeholder, allowNone = true, amountCents, disabled }: CategorySelectProps) {
  const { t } = useTranslation("app");
  const [open, setOpen] = useState(false);
  const { data: categories } = useCategories();
  const direction = amountCents === undefined ? null : amountCents > 0 ? "einnahme" : "ausgabe";
  const fits = (parent: { direction: string }) => direction === null || parent.direction === direction;
  const groups = groupCategories(categories ?? []).sort((a, b) => Number(fits(b.parent)) - Number(fits(a.parent)) || a.parent.sort_order - b.parent.sort_order);
  const selected = groups.flatMap((group) => group.options).find((option) => option.category.id === value);

  function choose(id: number | null) {
    onChange(id);
    setOpen(false);
  }

  return (
    <Popover open={!disabled && open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="w-full justify-between gap-2 font-normal">
          <span className={cn("flex min-w-0 items-center gap-2", !selected && "text-subtle")}>
            {selected && <CategoryIcon categoryId={selected.category.id} categories={categories} className="size-5 rounded-md [&>svg]:size-3" />}
            <span className="truncate">{selected?.label ?? placeholder ?? t(allowNone ? "categorySelect.none" : "categorySelect.choose")}</span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto min-w-[280px] max-w-[360px] p-0" align="start">
        <Command filter={(text, search) => (text.toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder={t("common.search")} />
          <CommandList className="max-h-[300px] overflow-y-auto" onWheel={(e) => e.stopPropagation()}>
            <CommandEmpty>{t("categorySelect.empty")}</CommandEmpty>
            {allowNone && (
              <CommandGroup>
                <CommandItem value={t("categorySelect.none")} onSelect={() => choose(null)}>
                  <span className="flex-1">{t("categorySelect.none")}</span>
                  {value === null && <Check className="size-4" />}
                </CommandItem>
              </CommandGroup>
            )}
            {groups.map(({ parent, options }) => (
              <CommandGroup key={parent.id} className={cn(!fits(parent) && "opacity-60")}>
                {options.map(({ category, label }) => (
                  // Der Text zum Suchen enthält auch die Hauptkategorie: „wohnen“ findet Miete und Strom.
                  <CommandItem key={category.id} value={label} onSelect={() => choose(category.id)} className={cn(category.id !== parent.id && "pl-10")}>
                    {category.id === parent.id && <CategoryIcon categoryId={category.id} categories={categories} className="size-6 rounded-[7px] [&>svg]:size-3.5" />}
                    <span className={cn("flex-1", category.id === parent.id && "font-medium")}>{translateCategoryName(category)}</span>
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
