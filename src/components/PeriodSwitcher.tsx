import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { todayIso, toIsoDate } from "@/lib/dates";
import { getPeriodRange, shiftPeriod, type PeriodType } from "@/lib/periods";
import { usePeriodStore, type PeriodScope } from "@/stores/periodStore";
import { useTranslation } from "react-i18next";

interface PeriodSwitcherProps {
  scope?: PeriodScope;
}

/** Woche, Monat, Quartal oder Jahr wählen und darin blättern. Jede Seite merkt sich ihren eigenen Zeitraum. */
export function PeriodSwitcher({ scope = "uebersicht" }: PeriodSwitcherProps) {
  const { t } = useTranslation("uebersicht");
  const type = usePeriodStore((s) => s.scopes[scope]?.type ?? s.type);
  const anchorIso = usePeriodStore((s) => s.scopes[scope]?.anchorIso ?? s.anchorIso);
  const setType = usePeriodStore((s) => s.setType);
  const setAnchorIso = usePeriodStore((s) => s.setAnchorIso);

  const anchor = new Date(`${anchorIso}T00:00:00`);
  const range = getPeriodRange(type, anchor);
  const isCurrent = range.from <= todayIso() && todayIso() <= range.to;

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
    <div className="flex items-center gap-2" aria-label={t("period_switcher.current")}>
      <Segmented
        label={t("period")}
        value={type}
        options={(Object.keys(TYPE_LABELS) as PeriodType[]).map((value) => ({ value, label: TYPE_LABELS[value] }))}
        onChange={(value) => setType(scope, value)}
      />
      <Button size="icon" variant="ghost" aria-label={t("period_switcher.prev")} onClick={() => shift(-1)}>
        <ChevronLeft className="size-4" />
      </Button>
      <span className="min-w-[130px] text-center text-sm font-medium text-ink" aria-live="polite">
        {range.label}
      </span>
      <Button size="icon" variant="ghost" aria-label={t("period_switcher.next")} onClick={() => shift(1)}>
        <ChevronRight className="size-4" />
      </Button>
      {!isCurrent && (
        <Button size="sm" variant="ghost" className="text-brand" onClick={() => setAnchorIso(scope, todayIso())}>
          {t("period_switcher.today")}
        </Button>
      )}
    </div>
  );
}
