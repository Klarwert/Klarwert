import { describe, expect, it } from "vitest";
import { isDue, lastSlot, nextSlot, type SyncSchedule } from "./schedule";

const daily: SyncSchedule = { interval: "daily", time: "08:00", weekday: 1 };
const weekly: SyncSchedule = { ...daily, interval: "weekly" };
const at = (text: string) => new Date(text);

describe("Zeitplan", () => {
  it("holt eine verpasste Zeit beim nächsten Öffnen nach", () => {
    const yesterday = at("2026-12-24T08:01").toISOString();
    expect(isDue(daily, yesterday, at("2026-12-25T07:59"))).toBe(false);
    expect(isDue(daily, yesterday, at("2026-12-25T08:00"))).toBe(true);
    // Der Rechner war drei Tage aus.
    expect(isDue(daily, yesterday, at("2026-12-28T02:00"))).toBe(true);
    // Heute um 9 von Hand geholt, vor morgen 8 Uhr passiert nichts mehr.
    expect(isDue(daily, at("2026-12-25T09:00").toISOString(), at("2026-12-26T07:00"))).toBe(false);
  });

  it("rechnet Wochentage richtig", () => {
    // Der 25.12.2026 ist ein Freitag, der letzte Montag war der 21.
    expect(lastSlot(weekly, at("2026-12-25T10:00"))).toEqual(at("2026-12-21T08:00"));
    expect(nextSlot(weekly, at("2026-12-25T10:00"))).toEqual(at("2026-12-28T08:00"));
    // Am Montag vor der Uhrzeit gilt noch die Vorwoche.
    expect(lastSlot(weekly, at("2026-12-28T07:00"))).toEqual(at("2026-12-21T08:00"));
    expect(nextSlot(weekly, at("2026-12-28T07:00"))).toEqual(at("2026-12-28T08:00"));
  });

  it("bleibt über die Zeitumstellung bei der Uhrzeit", () => {
    expect(nextSlot(daily, at("2026-10-24T09:00"))).toEqual(at("2026-10-25T08:00"));
    expect(nextSlot(daily, at("2026-03-28T09:00"))).toEqual(at("2026-03-29T08:00"));
  });

  it("kennt mehrmals täglich und aus", () => {
    const hours: SyncSchedule = { ...daily, interval: "hours" };
    const synced = at("2026-12-25T08:00").toISOString();
    expect(isDue(hours, synced, at("2026-12-25T13:59"))).toBe(false);
    expect(isDue(hours, synced, at("2026-12-25T14:00"))).toBe(true);
    expect(isDue({ ...daily, interval: "off" }, null, at("2026-12-25T14:00"))).toBe(false);
    expect(isDue(daily, null, at("2026-12-25T07:00"))).toBe(true);
  });
});
