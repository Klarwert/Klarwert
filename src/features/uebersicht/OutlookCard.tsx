import { useTranslation } from "react-i18next";
import { BigNumber } from "@/components/BigNumber";
import { useQuery } from "@tanstack/react-query";
import { getMonthOutlook } from "@/db/repositories/dashboard";
import { formatDate, todayIso } from "@/lib/dates";
import { formatEur, formatEurSigned } from "@/lib/money";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useSettingsStore } from "@/stores/settingsStore";

const MAX_UPCOMING = 3;

/** Was bis Monatsende noch übrig ist, mit der ganzen Rechnung daneben statt einer Zahl ohne Herkunft. */
export function OutlookCard() {
  const { t } = useTranslation("uebersicht");
  const assetId = useGlobalFilterStore((s) => s.selectedAccountId);
  const personId = useGlobalFilterStore((s) => s.selectedPersonId);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const today = todayIso();
  const { data } = useQuery({
    queryKey: ["dashboard-outlook", assetId, personId, today],
    queryFn: () => getMonthOutlook({ assetId, personId }, today),
  });
  if (!data || (data.incomeCents === 0 && data.spentCents === 0)) return null;

  const rows = [
    { key: "income", cents: data.incomeCents - data.expectedIncomeCents },
    { key: "expected", cents: data.expectedIncomeCents },
    { key: "spent", cents: -data.spentCents },
    { key: "upcoming", cents: -data.upcomingCents },
  ] as const;
  const next = data.upcoming.slice(0, MAX_UPCOMING).map((u) => `${u.name} (${formatDate(u.date, dateFormat)})`);

  return (
    <section className="card flex flex-col p-6">
      <h2 className="text-sm text-subtle">{t("outlook.title")}</h2>
      <p className="mt-1">
        <BigNumber className={data.availableCents < 0 ? "text-negative" : undefined}>{formatEur(data.availableCents)}</BigNumber>
      </p>
      <p className="mt-1 text-xs text-subtle">{next.length > 0 ? t("outlook.next", { items: next.join(", ") }) : t("outlook.nothingDue")}</p>
      <dl className="mt-auto space-y-1.5 pt-4 text-sm">
          {rows
            .filter((row) => row.cents !== 0)
            .map((row) => (
              <div key={row.key} className="flex justify-between gap-3">
                <dt className="text-subtle">{t(`outlook.${row.key}`)}</dt>
                <dd className="num text-ink">{formatEurSigned(row.cents)}</dd>
              </div>
            ))}
      </dl>
    </section>
  );
}
