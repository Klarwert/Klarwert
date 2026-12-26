import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/Card";
import { slotColor, WEALTH_COLORS, type ChartColor } from "@/components/charts/colors";
import { Donut } from "@/components/charts/Donut";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { loadExposures } from "@/db/repositories/exposure";
import { useExposureLabel } from "@/features/depot/useExposureLabel";
import { formatEur, formatPercent } from "@/lib/money";
import { groupExposure, type ExposureItem, type ExposureView } from "@/lib/portfolio/exposure";
import type { PortfolioReport } from "@/lib/portfolio/report";

const VIEWS = ["class", "region", "country", "sector"] as const;
type View = (typeof VIEWS)[number];

/** So viele Länder stehen einzeln da, der Rest unter „Weitere Länder“. */
const MAX_COUNTRIES = 8;
const OPEN_COLORS: Record<string, ChartColor> = { unknown: "other", not_equity: "subtle", more: "other" };

interface Props {
  report: PortfolioReport;
  onSelect: (isin: string) => void;
}

/** Worauf sich das Depot verteilt: Anlageklasse, Region, Land oder Branche. */
export function AllocationCard({ report, onSelect }: Props) {
  const { t } = useTranslation("depot");
  const [view, setView] = useState<View>("class");
  return (
    <Card title={t("allocation.title")}>
      <Segmented label={t("allocation.by")} value={view} options={VIEWS.map((v) => ({ value: v, label: t(`allocation.views.${v}`) }))} onChange={setView} className="mb-5" />
      {view === "class" ? (
        <>
          <Donut
            centerLabel={t("figures.value")}
            items={report.classes.map((c) => ({ key: c.assetClass, label: t(`assetClass.${c.assetClass}`), cents: c.cents, color: WEALTH_COLORS[c.assetClass] }))}
          />
          {report.classes.some((c) => c.assetClass === "other") && <p className="mt-3 text-xs text-subtle">{t("allocation.hint")}</p>}
        </>
      ) : (
        <ExposureDonut report={report} view={view} onSelect={onSelect} />
      )}
    </Card>
  );
}

function ExposureDonut({ report, view, onSelect }: Props & { view: ExposureView }) {
  const { t } = useTranslation("depot");
  const labelOf = useExposureLabel();
  const [open, setOpen] = useState<string | null>(null);
  const { positions } = report;
  const { data: exposures } = useQuery({
    queryKey: ["portfolio-exposure", positions.map((p) => p.isin)],
    queryFn: () => loadExposures(positions),
    placeholderData: (previous) => previous,
  });
  if (!exposures) return null;

  const groups = groupExposure(positions, exposures, view);
  const known = groups.filter((g) => !(g.key in OPEN_COLORS));
  const rest = view === "country" && known.length > MAX_COUNTRIES ? known.slice(MAX_COUNTRIES - 1) : [];
  const items: ExposureItem[] = [
    ...known.slice(0, known.length - rest.length),
    ...(rest.length > 0 ? [{ key: "more", cents: rest.reduce((sum, g) => sum + g.cents, 0), parts: rest.map((g) => ({ isin: "", name: labelOf(view, g.key), cents: g.cents })) }] : []),
    ...groups.filter((g) => g.key in OPEN_COLORS),
  ];
  // Kleine Lücken in einem Index kann niemand schließen, deshalb zählt nur, was ganz ohne Angabe ist.
  const missing = positions.filter((p) => exposures.get(p.isin)?.[view === "sector" ? "sector" : "country"].source === "none").length;
  const current = items.find((item) => item.key === open);

  return (
    <>
      {/* Untereinander: Namen wie „Konsum (nicht zyklisch)“ passen nicht neben den Ring. */}
      <Donut
        className="flex-col flex-nowrap items-stretch"
        centerLabel={t("figures.value")}
        items={items.map((item, i) => ({ key: item.key, label: labelOf(view, item.key), cents: item.cents, color: OPEN_COLORS[item.key] ?? slotColor(i), onClick: () => setOpen(item.key) }))}
      />
      {missing > 0 && <p className="mt-3 text-xs text-subtle">{t("exposure.missing", { count: missing })}</p>}
      {current && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setOpen(null)}>
          <DialogContent className="grid max-h-[85vh] max-w-[520px] grid-rows-[auto_minmax(0,1fr)]">
            <DialogHeader>
              <DialogTitle>
                {labelOf(view, current.key)} <span className="num">{formatEur(current.cents)}</span>
              </DialogTitle>
              <DialogDescription>{t(current.key === "unknown" ? "exposure.unknownHint" : current.key === "not_equity" ? "exposure.notEquityHint" : current.key === "more" ? "exposure.moreHint" : "exposure.partsHint")}</DialogDescription>
            </DialogHeader>
            <ul className="-mx-2 overflow-y-auto text-sm">
              {current.parts.map((part) => {
                const content = (
                  <>
                    <span className="min-w-0 flex-1 truncate text-left text-ink">{part.name}</span>
                    <span className="num shrink-0 text-ink">{formatEur(part.cents)}</span>
                    <span className="num w-12 shrink-0 text-right text-subtle">{formatPercent(part.cents / current.cents, { digits: 0 })}</span>
                  </>
                );
                return (
                  <li key={part.isin || part.name}>
                    {part.isin ? (
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 rounded-control px-2 py-2 hover:bg-fill"
                        onClick={() => {
                          setOpen(null);
                          onSelect(part.isin);
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-3 px-2 py-2">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
