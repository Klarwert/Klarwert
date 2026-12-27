import { ListFilter, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { cn } from "@/lib/utils";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";

const ALL = "all";

/** Konto und Person, je eine Auswahl. Bei nur einem Konto oder einer Person gibt es nichts zu filtern. */
export function useAccountAndPerson() {
  const { t } = useTranslation("app");
  const { data: accounts = [] } = useAssets(false);
  const { data: persons = [] } = usePersons();
  const { selectedAccountId, selectedPersonId, setSelectedAccountId, setSelectedPersonId } = useGlobalFilterStore();
  return [
    { key: "account" as const, title: t("globalbar.accountFilter"), all: t("globalbar.allAccounts"), items: accounts, selected: selectedAccountId, select: setSelectedAccountId },
    { key: "person" as const, title: t("globalbar.personFilter"), all: t("globalbar.allPersons"), items: persons, selected: selectedPersonId, select: setSelectedPersonId },
  ].filter((f) => f.items.length > 1 || f.selected !== null);
}

export function FilterMenu() {
  const { t } = useTranslation("app");
  const filters = useAccountAndPerson();
  if (filters.length === 0) return null;
  const active = filters.some((f) => f.selected !== null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("globalbar.filter")} title={t("globalbar.filterHint")} className={cn(active && "text-brand")}>
          <ListFilter className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {filters.map((filter, i) => (
          <div key={filter.key}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs font-medium text-subtle">{filter.title}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={String(filter.selected ?? ALL)} onValueChange={(v) => filter.select(v === ALL ? null : Number(v))}>
              <DropdownMenuRadioItem value={ALL}>{filter.all}</DropdownMenuRadioItem>
              {filter.items.map((item) => (
                <DropdownMenuRadioItem key={item.id} value={String(item.id)}>
                  <span className="truncate">{item.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Zeigt nur, was gerade eingeschränkt ist. Ein Klick hebt es wieder auf. */
export function ActiveFilters() {
  const { t } = useTranslation("app");
  return (
    <div className="flex min-w-0 items-center gap-2">
      {useAccountAndPerson().map((filter) => {
        const name = filter.items.find((item) => item.id === filter.selected)?.name;
        if (!name) return null;
        const label = t("globalbar.removeFilter", { name });
        return (
          <button
            key={filter.key}
            type="button"
            aria-label={label}
            title={label}
            onClick={() => filter.select(null)}
            className="flex h-8 min-w-0 max-w-[220px] items-center gap-1.5 rounded-pill bg-brand/10 pl-3.5 pr-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-brand/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="truncate">{name}</span>
            <X className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
