import {
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  startOfQuarter,
  endOfQuarter,
  startOfYear,
  endOfYear,
  addWeeks,
  addMonths,
  addQuarters,
  addYears,
  format,
} from "date-fns";
import { de, enUS } from "date-fns/locale";
import i18n from "@/i18n";
import { getWeekStartDay } from "@/lib/dates";

function getDateFnsLocale() {
  return i18n.language === "en" ? enUS : de;
}

export type PeriodType = "week" | "month" | "quarter" | "year";

/** Von Tag zu Tag, beide eingeschlossen */
export interface DateRange {
  from: string;
  to: string;
}

export interface PeriodRange extends DateRange {
  label: string;
}

/** Wer Anfang und Ende vertauscht, meint trotzdem die Tage dazwischen. */
export const orderedRange = ({ from, to }: DateRange): DateRange => (from <= to ? { from, to } : { from: to, to: from });

function iso(d: Date): string {
  return format(d, "yyyy-MM-dd");
}

export function getPeriodRange(type: PeriodType, anchor: Date): PeriodRange {
  switch (type) {
    case "week": {
      const weekStartsOn = getWeekStartDay();
      const from = startOfWeek(anchor, { weekStartsOn });
      const to = endOfWeek(anchor, { weekStartsOn });
      const label = i18n.t("app:periods.weekLabel", { week: format(from, "w"), year: format(from, "yyyy") });
      return { from: iso(from), to: iso(to), label };
    }
    case "month": {
      const from = startOfMonth(anchor);
      const to = endOfMonth(anchor);
      return { from: iso(from), to: iso(to), label: format(from, "MMMM yyyy", { locale: getDateFnsLocale() }) };
    }
    case "quarter": {
      const from = startOfQuarter(anchor);
      const to = endOfQuarter(anchor);
      return { from: iso(from), to: iso(to), label: `Q${format(from, "Q")} ${format(from, "yyyy")}` };
    }
    case "year": {
      const from = startOfYear(anchor);
      const to = endOfYear(anchor);
      return { from: iso(from), to: iso(to), label: format(from, "yyyy") };
    }
  }
}

export function shiftPeriod(type: PeriodType, anchor: Date, dir: 1 | -1): Date {
  switch (type) {
    case "week":
      return addWeeks(anchor, dir);
    case "month":
      return addMonths(anchor, dir);
    case "quarter":
      return addQuarters(anchor, dir);
    case "year":
      return addYears(anchor, dir);
  }
}
