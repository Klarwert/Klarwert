import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { DateInput } from "@/components/DateInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { formatDate, todayIso, toIsoDate } from "@/lib/dates";
import { getPeriodRange, orderedRange, shiftPeriod, type DateRange, type PeriodType } from "@/lib/periods";
import { usePeriodStore, type PeriodScope } from "@/stores/periodStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTranslation } from "react-i18next";

interface PeriodSwitcherProps {
  scope?: PeriodScope;
  /** Eigener Zeitraum von Tag zu Tag. Er geht vor, solange er gesetzt ist. */
  range?: DateRange | null;
  /** Nur Seiten, die einen eigenen Zeitraum können, geben das mit. */
  onRangeChange?: (range: DateRange | null) => void;
  /** Statt Woche, Monat, Quartal und Jahr: So heißt der Ausschnitt, in dem es nichts zu blättern gibt. */
  fixedLabel?: string;
}

/** Woche, Monat, Quartal oder Jahr wählen und darin blättern. Jede Seite merkt sich ihren eigenen Zeitraum. */
export function PeriodSwitcher({ scope = "uebersicht", range: ownRange = null, onRangeChange, fixedLabel }: PeriodSwitcherProps) {
  const { t } = useTranslation("uebersicht");
  const type = usePeriodStore((s) => s.scopes[scope]?.type ?? s.type);
  const anchorIso = usePeriodStore((s) => s.scopes[scope]?.anchorIso ?? s.anchorIso);
  const setType = usePeriodStore((s) => s.setType);
  const setAnchorIso = usePeriodStore((s) => s.setAnchorIso);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);

  const anchor = new Date(`${anchorIso}T00:00:00`);
  const range = getPeriodRange(type, anchor);
  const isCurrent = range.from <= todayIso() && todayIso() <= range.to;
  const canPage = ownRange === null && fixedLabel === undefined;
  const label = ownRange ? `${formatDate(ownRange.from, dateFormat)} – ${formatDate(ownRange.to, dateFormat)}` : (fixedLabel ?? range.label);

  const TYPE_LABELS: Record<PeriodType, string> = {
    week: t("period_switcher.week"),
    month: t("period_switcher.month"),
    quarter: t("period_switcher.quarter"),
    year: t("period_switcher.year"),
  };

  function shift(dir: 1 | -1) {
    setAnchorIso(scope, toIsoDate(shiftPeriod(type, anchor, dir)));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t("period_switcher.current")}>
      {fixedLabel === undefined && (
        <Segmented<PeriodType | "own">
          label={t("period")}
          value={ownRange ? "own" : type}
          options={(Object.keys(TYPE_LABELS) as PeriodType[]).map((value) => ({ value, label: TYPE_LABELS[value] }))}
          onChange={(value) => {
            if (value === "own") return;
            onRangeChange?.(null);
            setType(scope, value);
          }}
        />
      )}
      {canPage && (
        <Button size="icon" variant="ghost" aria-label={t("period_switcher.prev")} onClick={() => shift(-1)}>
          <ChevronLeft className="size-4" />
        </Button>
      )}
      {onRangeChange ? (
        <RangePicker label={label} start={ownRange ?? (fixedLabel === undefined ? range : { from: `${todayIso().slice(0, 4)}-01-01`, to: todayIso() })} onApply={onRangeChange} />
      ) : (
        <span className="min-w-[130px] text-center text-sm font-medium text-ink" aria-live="polite">
          {label}
        </span>
      )}
      {canPage && (
        <Button size="icon" variant="ghost" aria-label={t("period_switcher.next")} onClick={() => shift(1)}>
          <ChevronRight className="size-4" />
        </Button>
      )}
      {ownRange && (
        <Button size="icon" variant="ghost" aria-label={t("period_switcher.clearRange")} title={t("period_switcher.clearRange")} onClick={() => onRangeChange?.(null)}>
          <X className="size-4" />
        </Button>
      )}
      {canPage && !isCurrent && (
        <Button size="sm" variant="ghost" className="text-brand" onClick={() => setAnchorIso(scope, todayIso())}>
          {t("period_switcher.today")}
        </Button>
      )}
    </div>
  );
}

/** Der Name des Zeitraums ist zugleich der Knopf für einen eigenen, von Tag zu Tag. */
function RangePicker({ label, start, onApply }: { label: string; start: DateRange; onApply: (range: DateRange) => void }) {
  const { t } = useTranslation(["uebersicht", "app"]);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(start);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(start);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="min-w-[130px] gap-1.5 text-sm" title={t("period_switcher.chooseRange")}>
          <span aria-live="polite">{label}</span>
          <ChevronDown className="size-3.5 text-subtle" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px]">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onApply(orderedRange(draft));
            setOpen(false);
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            {(["from", "to"] as const).map((side) => (
              <div key={side} className="space-y-1.5">
                <Label htmlFor={`range-${side}`}>{t(`period_switcher.${side}`)}</Label>
                <DateInput id={`range-${side}`} value={draft[side]} onChange={(day) => setDraft((d) => ({ ...d, [side]: day }))} />
              </div>
            ))}
          </div>
          <Button type="submit" size="sm" className="w-full">
            {t("app:common.apply")}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
