import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BigNumber } from "@/components/BigNumber";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { loadPortfolioReport } from "@/db/repositories/portfolio";
import { formatDate } from "@/lib/dates";
import { formatEur, formatEurSigned, formatPercent } from "@/lib/money";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";

/** Wie sich die Geldanlage entwickelt, in einem Blick. Alles Weitere steht auf der Depot-Seite. */
export function DepotCard({ assets }: { assets: AssetWithOwners[] }) {
  const { t } = useTranslation("uebersicht");
  const navigate = useNavigationStore((s) => s.navigate);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const ids = assets.filter((a) => a.account_type === "depot").map((a) => a.id);
  const { data: report } = useQuery({
    queryKey: ["portfolio-report", ids, "1y"],
    queryFn: () => loadPortfolioReport(ids, "1y"),
    enabled: ids.length > 0,
  });
  if (!report || report.positions.length === 0) return null;

  const { performance } = report;
  const change = { amount: formatEurSigned(performance.gainCents), rate: formatPercent(performance.ttwror, { signed: true }) };
  const byDay = report.positions.filter((p) => p.dayChange !== null && p.dayChange !== undefined).sort((a, b) => (b.dayChange ?? 0) - (a.dayChange ?? 0));
  const best = byDay[0];
  const worst = byDay[byDay.length - 1];

  return (
    <button type="button" onClick={() => navigate("depot")} className="card card-link flex flex-col p-6 text-left">
      <h2 className="text-sm text-subtle">{t("depot.title")}</h2>
      <p className="mt-1">
        <BigNumber>{formatEur(performance.endValueCents)}</BigNumber>
      </p>
      <p className={`num mt-1 text-xs ${performance.gainCents < 0 ? "text-negative" : "text-positive"}`}>
        {report.days >= 360 ? t("depot.change", change) : t("depot.changeSince", { ...change, date: formatDate(report.from, dateFormat) })}
      </p>
      <dl className="mt-auto w-full space-y-1.5 pt-4 text-sm">
        {best && worst && best !== worst && (
          <>
            {([["best", best], ["worst", worst]] as const).map(([key, position]) => (
              <div key={key} className="flex justify-between gap-3">
                <dt className="flex min-w-0 items-center gap-1.5 text-subtle" title={`${t(`depot.${key}`)}: ${position.name}`}>
                  {key === "best" ? <ArrowUp className="size-3.5 shrink-0" aria-hidden="true" /> : <ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{position.name}</span>
                </dt>
                <dd className="num text-ink">{formatPercent(position.dayChange ?? 0, { signed: true })}</dd>
              </div>
            ))}
          </>
        )}
        {report.expectedDividendsCents > 0 && (
          <div className="flex justify-between gap-3">
            <dt className="min-w-0 truncate text-subtle">{t("depot.dividends")}</dt>
            <dd className="num text-ink">{formatEur(report.expectedDividendsCents)}</dd>
          </div>
        )}
      </dl>
    </button>
  );
}
