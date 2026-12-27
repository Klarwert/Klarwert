import { describe, expect, it } from "vitest";
import { backupTime, isBackupDue } from "@/lib/backups";

describe("automatische Sicherungen", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const NEWEST = "thesarium-2026-12-24T11-59-58-001Z.db";

  it("sind fällig, wenn die letzte alt genug ist", () => {
    expect(isBackupDue(undefined, "daily", now)).toBe(true);
    expect(isBackupDue(NEWEST, "daily", now)).toBe(true);
    expect(isBackupDue("thesarium-2026-12-24T12-00-01-000Z.db", "daily", now)).toBe(false);
    expect(isBackupDue(NEWEST, "weekly", now)).toBe(false);
    expect(isBackupDue("thesarium-2026-12-18T11-00-00-000Z.db", "weekly", now)).toBe(true);
    expect(isBackupDue(undefined, "off", now)).toBe(false);
  });

  it("tragen ihren Zeitpunkt im Namen", () => {
    const local = new Date("2026-12-24T11:59:58Z");
    expect(backupTime(NEWEST)).toEqual({
      date: `2026-12-${String(local.getDate()).padStart(2, "0")}`,
      time: `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`,
    });
    expect(backupTime("thesarium.db")).toBeNull();
  });
});
