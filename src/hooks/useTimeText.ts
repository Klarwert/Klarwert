import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, timestampToIsoDate, timestampToTime, todayIso } from "@/lib/dates";
import { useSettingsStore } from "@/stores/settingsStore";

/** Zeitpunkt zum Lesen: „heute, 18:05 Uhr“ oder „23.12.2026, 18:05 Uhr“. */
export function useTimeText(): (timestamp: string) => string {
  const { t } = useTranslation("app");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  return useCallback(
    (timestamp) => {
      const date = timestampToIsoDate(timestamp);
      const day = date === todayIso() ? t("common.today") : formatDate(date, dateFormat);
      return t("common.timeOn", { day, time: timestampToTime(timestamp) });
    },
    [t, dateFormat],
  );
}
