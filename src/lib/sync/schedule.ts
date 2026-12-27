/** Wann Thesarium von selbst neue Daten holt. Eine verpasste Zeit gilt als fällig und wird nachgeholt. */

export const SYNC_INTERVALS = ["hours", "daily", "weekly", "off"] as const;
export type SyncInterval = (typeof SYNC_INTERVALS)[number];

export interface SyncSchedule {
  interval: SyncInterval;
  /** "HH:MM", für täglich und wöchentlich */
  time: string;
  /** 0 = Sonntag, wie bei Date.getDay() */
  weekday: number;
}

/** Banken erlauben etwa vier Abrufe am Tag ohne Beisein des Kunden. */
export const HOURS_BETWEEN = 6;
const HOUR_MS = 3_600_000;

/** Die geplante Zeit am Tag `days` Tage nach heute. Über Datumsteile, damit die Zeitumstellung nichts verschiebt. */
function slotOn(schedule: SyncSchedule, now: Date, days: number): Date {
  const [hours, minutes] = schedule.time.split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hours, minutes);
}

/** Die letzte geplante Zeit bis jetzt. `null`: Es gibt keinen Plan. */
export function lastSlot(schedule: SyncSchedule, now: Date): Date | null {
  if (schedule.interval === "off") return null;
  if (schedule.interval === "hours") return new Date(now.getTime() - HOURS_BETWEEN * HOUR_MS);
  const daysBack = schedule.interval === "daily" ? 0 : (now.getDay() - schedule.weekday + 7) % 7;
  const slot = slotOn(schedule, now, -daysBack);
  return slot <= now ? slot : slotOn(schedule, now, -daysBack - (schedule.interval === "daily" ? 1 : 7));
}

/** Ist seit der letzten geplanten Zeit nichts geholt worden? */
export function isDue(schedule: SyncSchedule, lastSyncAt: string | null, now: Date): boolean {
  const slot = lastSlot(schedule, now);
  return slot !== null && (!lastSyncAt || Date.parse(lastSyncAt) <= slot.getTime());
}

/** Der nächste Termin, `null` ohne feste Uhrzeit. */
export function nextSlot(schedule: SyncSchedule, now: Date): Date | null {
  if (schedule.interval === "off" || schedule.interval === "hours") return null;
  const last = lastSlot(schedule, now);
  return last && slotOn(schedule, last, schedule.interval === "daily" ? 1 : 7);
}
