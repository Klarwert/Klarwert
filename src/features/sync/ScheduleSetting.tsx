import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveSyncSchedule } from "@/lib/sync/engine";
import { nextSlot, SYNC_INTERVALS, type SyncInterval, type SyncSchedule } from "@/lib/sync/schedule";
import { useSyncSchedule } from "./useSync";

/** Montag zuerst */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
/** Der 4. Januar 1970 war ein Sonntag. */
const weekdayName = (day: number, language: string) => new Intl.DateTimeFormat(language, { weekday: "long" }).format(new Date(1970, 0, 4 + day));

/** Wann Klarwert von selbst neue Buchungen und Kurse holt. */
export function ScheduleSetting() {
  const { t, i18n } = useTranslation("sync");
  const queryClient = useQueryClient();
  const { data: schedule } = useSyncSchedule();
  if (!schedule) return null;

  const change = (next: Partial<SyncSchedule>) =>
    void saveSyncSchedule({ ...schedule, ...next }).then(() => queryClient.invalidateQueries({ queryKey: ["sync-schedule"] }));

  const next = nextSlot(schedule, new Date());
  const nextText = next && new Intl.DateTimeFormat(i18n.language, { weekday: "long", hour: "2-digit", minute: "2-digit" }).format(next);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-ink">{t("schedule.label")}</span>
        <Select value={schedule.interval} onValueChange={(v) => change({ interval: v as SyncInterval })}>
          <SelectTrigger className="w-[190px]" aria-label={t("schedule.label")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SYNC_INTERVALS.map((interval) => (
              <SelectItem key={interval} value={interval}>
                {t(`schedule.${interval}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {schedule.interval === "weekly" && (
          <Select value={String(schedule.weekday)} onValueChange={(v) => change({ weekday: Number(v) })}>
            <SelectTrigger className="w-[140px]" aria-label={t("schedule.weekday")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEKDAYS.map((day) => (
                <SelectItem key={day} value={String(day)}>
                  {weekdayName(day, i18n.language)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {(schedule.interval === "daily" || schedule.interval === "weekly") && (
          <Input type="time" className="w-[104px]" aria-label={t("schedule.time")} value={schedule.time} onChange={(e) => e.target.value && change({ time: e.target.value })} />
        )}
      </div>
      <p className="text-xs leading-relaxed text-subtle">
        {nextText && `${t("schedule.next", { at: nextText })} `}
        {t(schedule.interval === "off" ? "schedule.offHint" : "schedule.catchUp")}
      </p>
    </div>
  );
}
