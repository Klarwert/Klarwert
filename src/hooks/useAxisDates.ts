import { useTranslation } from "react-i18next";
import { LONG_SPAN_DAYS, spanDays } from "@/components/charts/scale";

/** Kurze Beschriftung für die Zeitachse: Tage bei kurzen, Monate bei langen Zeiträumen. */
export function useAxisDates(dates: string[]): string[] {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, spanDays(dates) > LONG_SPAN_DAYS ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });
  return dates.map((iso) => format.format(new Date(`${iso}T00:00:00`)));
}
