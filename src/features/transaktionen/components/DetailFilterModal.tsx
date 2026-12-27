import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useTranslation } from 'react-i18next';
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/AmountInput";
import { useAccountAndPerson } from "@/components/FilterMenu";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CategorySelect } from "@/components/CategorySelect";
import { ChevronDown } from "lucide-react";
import { useTags } from "@/hooks/useTags";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import type { Tristate } from "@/db/repositories/transactions";
import { formatAmountInputOnBlur, parseAmountOrNaN } from "@/lib/money";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";

export interface DetailFilterState {
  categoryId: number | null;
  tagId: number | null;
  sparzweckId: number | null;
  amountMin: string;
  amountMax: string;
  contract: Tristate;
  transfer: Tristate;
  saving: Tristate;
  reviewed: Tristate;
  excludedFromStats: Tristate;
  uncategorized: Tristate;
}

/** Im Fenster stehen auch Konto und Person. Sie gelten auf allen Seiten und liegen deshalb im gemeinsamen Speicher. */
type FormState = DetailFilterState & Record<"account" | "person", number | null>;

export const EMPTY_DETAIL_FILTER: DetailFilterState = {
  categoryId: null,
  tagId: null,
  sparzweckId: null,
  amountMin: "",
  amountMax: "",
  contract: "all",
  transfer: "all",
  saving: "all",
  reviewed: "all",
  excludedFromStats: "all",
  uncategorized: "all",
};

/** Grenze in Cent. Ohne lesbaren Betrag gilt keine, statt dass die Liste leer bleibt. */
export function amountLimit(text: string): number | undefined {
  const cents = parseAmountOrNaN(text);
  return Number.isNaN(cents) ? undefined : cents;
}

interface DetailFilterModalProps {
  open: boolean;
  initial: DetailFilterState;
  onOpenChange: (open: boolean) => void;
  onApply: (filter: DetailFilterState) => void;
}

export const TRISTATE_KEYS = ["contract", "transfer", "saving", "reviewed", "excludedFromStats", "uncategorized"] as const;

export function DetailFilterModal({ open, initial, onOpenChange, onApply }: DetailFilterModalProps) {
  const { t } = useTranslation(['transaktionen', 'app', 'uebersicht']);
  const accountAndPerson = useAccountAndPerson();
  const { selectedAccountId, selectedPersonId } = useGlobalFilterStore();
  const [state, setState] = useState<FormState>({ ...initial, account: selectedAccountId, person: selectedPersonId });
  const { data: tags } = useTags();
  const { data: sparzwecke } = useSparzwecke();

  useEffect(() => {
    if (open) setState({ ...initial, account: selectedAccountId, person: selectedPersonId });
  }, [open, initial, selectedAccountId, selectedPersonId]);

  function setTristate(key: keyof DetailFilterState, value: Tristate) {
    setState((prev) => ({ ...prev, [key]: value }));
  }

  function handleApply() {
    const { account, person, ...detail } = state;
    let [amountMin, amountMax] = [detail.amountMin, detail.amountMax].map((text) => (amountLimit(text) === undefined ? "" : formatAmountInputOnBlur(text)));
    if ((amountLimit(amountMin) ?? -Infinity) > (amountLimit(amountMax) ?? Infinity)) [amountMin, amountMax] = [amountMax, amountMin];
    for (const filter of accountAndPerson) filter.select(filter.key === "account" ? account : person);
    onApply({ ...detail, amountMin, amountMax });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t('filter.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {accountAndPerson.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {accountAndPerson.map((filter) => (
                <div key={filter.key} className="min-w-0 space-y-1.5">
                  <Label htmlFor={`filter-${filter.key}`}>{filter.title}</Label>
                  <Select
                    value={String(state[filter.key] ?? "all")}
                    onValueChange={(v) => setState((p) => ({ ...p, [filter.key]: v === "all" ? null : Number(v) }))}
                  >
                    <SelectTrigger id={`filter-${filter.key}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{filter.all}</SelectItem>
                      {filter.items.map((item) => (
                        <SelectItem key={item.id} value={String(item.id)}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>{t('filter.category')}</Label>
            <CategorySelect
              value={state.categoryId}
              onChange={(v) => setState((p) => ({ ...p, categoryId: v }))}
              allowNone={false}
              placeholder={t("app:common.allCategories")}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-tag">{t('app:common.tags')}</Label>
            <Select
              value={state.tagId ? String(state.tagId) : "all"}
              onValueChange={(v) => setState((p) => ({ ...p, tagId: v === "all" ? null : Number(v) }))}
            >
              <SelectTrigger id="filter-tag">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filter.allTags')}</SelectItem>
                {tags?.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-sparzweck">{t('filter.savingsGoal')}</Label>
            <Select
              value={state.sparzweckId ? String(state.sparzweckId) : "all"}
              onValueChange={(v) =>
                setState((p) => ({ ...p, sparzweckId: v === "all" ? null : Number(v) }))
              }
            >
              <SelectTrigger id="filter-sparzweck">
                <SelectValue placeholder={t('filter.allSavingsGoals')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filter.allSavingsGoals')}</SelectItem>
                {sparzwecke?.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="filter-amount-min">{t('filter.amountMin')}</Label>
              <AmountInput id="filter-amount-min" value={state.amountMin} onChange={(amountMin) => setState((p) => ({ ...p, amountMin }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filter-max">{t('filter.amountMax')}</Label>
              <AmountInput id="filter-max" value={state.amountMax} onChange={(amountMax) => setState((p) => ({ ...p, amountMax }))} />
            </div>
          </div>

          <Collapsible>
            <CollapsibleTrigger className="flex items-center gap-1 text-sm text-brand">
              <ChevronDown className="size-4" />
              {t('app:common.more')}
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-3 space-y-3">
              {TRISTATE_KEYS.map((key) => (
                <div key={key} className="flex items-center justify-between">
                  <Label>{t(`filter.flags.${key}`)}</Label>
                  <div className="flex gap-1">
                    {(["all", "only", "without"] as Tristate[]).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setTristate(key, v)}
                        className={`rounded-control border px-2 py-1 text-xs ${
                          state[key] === v ? "border-brand bg-brand/10" : "border-border"
                        }`}
                      >
                        {t(`app:common.${v}`)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        </div>
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => setState({ ...EMPTY_DETAIL_FILTER, account: null, person: null })}>{t('app:common.reset')}</Button>
          <Button onClick={handleApply}>{t('app:common.apply')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
