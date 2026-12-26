import { useTranslation } from "react-i18next";
import type { NetWorthPoint } from "@/db/repositories/networth";
import { useAxisDates } from "@/hooks/useAxisDates";
import { formatDate } from "@/lib/dates";
import { formatEur, formatEurSigned } from "@/lib/money";
import { useSettingsStore } from "@/stores/settingsStore";
import type { ChartColor } from "./colors";
import { LineChart } from "./LineChart";

interface NetWorthLineChartProps {
  data: NetWorthPoint[];
  name: string;
  color?: ChartColor;
  onRange: (from: number, to: number) => void;
  selection: [number, number] | null;
}

/** Vermögensverlauf ohne Achsen: Die Summe steht groß darüber, die Kurve zeigt nur den Weg dorthin. */
export function NetWorthLineChart({ data, name, color = "brand", onRange, selection }: NetWorthLineChartProps) {
  const { t } = useTranslation("vermoegen");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const axis = useAxisDates(data.map((d) => d.date));
  if (data.length === 0) return null;
  const values = data.map((d) => d.cents);
  const last = data.length - 1;
  return (
    <LineChart
      quiet
      labels={axis.map((text, i) => (i === last ? t("netWorth.today") : text))}
      titles={data.map((d) => formatDate(d.date, dateFormat))}
      series={[{ name, values, color }]}
      extraRows={(i) => (i === 0 ? [] : [{ name: t("netWorth.sinceStart"), value: formatEurSigned(values[i] - values[0]), strong: true }])}
      label={t("netWorthChartSummary", { from: formatEur(values[0]), to: formatEur(values[last]) })}
      height={270}
      format={formatEur}
      onRange={onRange}
      selection={selection}
    />
  );
}
