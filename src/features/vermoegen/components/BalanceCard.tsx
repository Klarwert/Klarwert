import { useTranslation } from "react-i18next";
import { BigNumber } from "@/components/BigNumber";
import { chartColor, WEALTH_COLORS, type ChartColor } from "@/components/charts/colors";
import type { AccountGroup } from "@/lib/portfolio/allocation";
import { formatEur, formatPercent } from "@/lib/money";

/** Dieselben Farben wie in der Aufteilung auf der Übersicht */
export const GROUP_COLORS: Record<AccountGroup, ChartColor> = {
  cash: WEALTH_COLORS.cash,
  savings: WEALTH_COLORS.savings,
  depots: WEALTH_COLORS.etf,
  valuables: WEALTH_COLORS.commodity,
  debt: "negative",
};

/** Bilanz in einer Zeile: Besitz, Schulden, Rest. Den Verlauf zeigt die Übersicht. */
export function BalanceCard({ groups }: { groups: { group: AccountGroup; cents: number }[] }) {
  const { t } = useTranslation("vermoegen");
  const owned = groups.filter((g) => g.group !== "debt" && g.cents > 0);
  const ownedCents = owned.reduce((sum, g) => sum + g.cents, 0);
  const debtCents = groups.find((g) => g.group === "debt")?.cents ?? 0;
  const figures = [
    ...(debtCents < 0 ? [{ key: "owned", cents: ownedCents }, { key: "debt", cents: debtCents }] as const : []),
    { key: debtCents < 0 ? "net" : "total", cents: ownedCents + debtCents } as const,
  ];
  return (
    <section className="card space-y-6 p-6">
      <dl className="flex flex-wrap gap-x-14 gap-y-4">
        {figures.map(({ key, cents }) => (
          <div key={key}>
            <dt className="text-sm text-subtle">{t(`balance.${key}`)}</dt>
            <dd className="mt-1 text-ink">
              <BigNumber>{formatEur(cents)}</BigNumber>
            </dd>
          </div>
        ))}
      </dl>
      {owned.length > 1 && (
        <div>
          <div className="flex h-2.5 gap-[3px] overflow-hidden rounded-full" aria-hidden="true">
            {owned.map(({ group, cents }) => (
              <span key={group} style={{ flex: cents, minWidth: 4, background: chartColor(GROUP_COLORS[group]) }} />
            ))}
          </div>
          <ul className="mt-3.5 flex flex-wrap gap-x-6 gap-y-1.5 text-[13px] text-subtle">
            {owned.map(({ group, cents }) => (
              <li key={group} className="flex items-center gap-2">
                <span className="size-2 rounded-full" style={{ background: chartColor(GROUP_COLORS[group]) }} aria-hidden="true" />
                {t(`accountGroups.${group}`)}
                <span className="num font-medium text-ink">{formatPercent(cents / ownedCents, { digits: 0 })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
