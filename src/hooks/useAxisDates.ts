import { useTranslation } from "react-i18next";
import { daysBetween } from "@/lib/portfolio/performance";

/** Kurze Beschriftung für die Zeitachse: Tage bei kurzen, Monate bei langen Zeiträumen. */
export function useAxisDates(dates: string[]): string[] {
  const { i18n } = useTranslation();
  const days = dates.length > 1 ? daysBetween(dates[0], dates[dates.length - 1]) : 0;
  const format = new Intl.DateTimeFormat(i18n.language, days > 92 ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });
  return dates.map((iso) => format.format(new Date(`${iso}T00:00:00`)));
}
