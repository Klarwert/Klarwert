import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { runMigrations } from "@/db/migrate";
import { archiveNotification, checkSystemNotifications, getUnreadNotificationCount, listNotifications, markAllNotificationsRead } from "@/db/repositories/notifications";
import i18n from "@/i18n";

/**
 * Regressionstest für die Sprach-/Währungs-Anbindung der System-Benachrichtigungen: die Nachrichten
 * wurden früher als fertiger deutscher Text mit hartem "€" erzeugt und genauso in der DB
 * gespeichert - unabhängig von Sprach-/Währungs-Einstellung. checkSystemNotifications()
 * aktualisiert eine bestehende Benachrichtigung bei jedem Lauf (siehe createOrUpdateNotification),
 * daher reicht es, die Nachricht über i18n zu erzeugen: ein erneuter Lauf nach Sprachwechsel
 * schreibt automatisch den übersetzten Text.
 */
beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

beforeEach(async () => {
  await i18n.changeLanguage("de");
});

describe("checkSystemNotifications", () => {
  it("erzeugt die Import-Erinnerung sprachabhängig", async () => {
    const db = await getDb();
    const staleDate = new Date();
    staleDate.setDate(staleDate.getDate() - 45);
    const res = await db.execute(
      "insert into assets (name, kind, account_type, last_import_at) values ($1, 'account', 'giro', $2)",
      ["Girokonto Test", staleDate.toISOString()],
    );
    const assetId = res.lastInsertId as number;

    await checkSystemNotifications();
    const deNotifications = await listNotifications();
    const deNotification = deNotifications.find((n) => n.type === "import_reminder" && n.ref_id === assetId);
    expect(deNotification?.message).toContain("Letzter Import liegt");
    expect(deNotification?.message).toContain("45 Tage");

    await i18n.changeLanguage("en");
    await checkSystemNotifications();
    const enNotifications = await listNotifications();
    const enNotification = enNotifications.find((n) => n.type === "import_reminder" && n.ref_id === assetId);
    expect(enNotification?.message).toContain("last import was");
    expect(enNotification?.message).toContain("45 days");
  });
});

describe("Meldung über mögliche Umbuchungen", () => {
  let assetId: number;

  /** Sorgt dafür, dass genau so viele Vorschläge offen sind, und prüft wie nach einem Klick in der App. */
  async function open(count: number) {
    const db = await getDb();
    await db.execute("update transactions set transfer_status = 'confirmed' where asset_id = $1", [assetId]);
    for (let i = 0; i < count; i += 1) {
      await db.execute(
        "insert into transactions (asset_id, booking_date, counterparty, amount_cents, source, fingerprint, is_transfer, transfer_status) values ($1, '2026-12-01', 'Eigenes Konto', -100, 'manual', $2, 1, 'suggested')",
        [assetId, crypto.randomUUID()],
      );
    }
    await checkSystemNotifications();
    return (await listNotifications()).find((n) => n.type === "transfer_detected");
  }

  beforeEach(async () => {
    const db = await getDb();
    await db.execute("delete from notifications");
    await db.execute("delete from assets");
    assetId = (await db.execute("insert into assets (name, kind, account_type) values ($1, 'account', 'giro')", ["Girokonto"])).lastInsertId as number;
  });

  it("bleibt gelesen, wenn man Vorschläge abarbeitet, und verschwindet am Ende", async () => {
    expect(await open(3)).toMatchObject({ message: "3 mögliche Umbuchungen", is_read: 0 });
    await markAllNotificationsRead();
    expect(await open(2)).toMatchObject({ message: "2 mögliche Umbuchungen", is_read: 1 });
    expect(await open(1)).toMatchObject({ message: "Eine mögliche Umbuchung", is_read: 1 });
    expect(await getUnreadNotificationCount()).toBe(0);
    expect(await open(0)).toBeUndefined();
  });

  it("wird wieder neu, wenn etwas dazukommt", async () => {
    await open(1);
    await markAllNotificationsRead();
    expect(await open(2)).toMatchObject({ is_read: 0 });
  });

  it("bleibt weggeklickt, bis etwas dazukommt", async () => {
    await archiveNotification((await open(3))!.id);
    expect(await open(3)).toBeUndefined();
    expect(await open(2)).toBeUndefined();
    expect(await open(3)).toMatchObject({ message: "3 mögliche Umbuchungen", is_read: 0 });
  });

  it("meldet nach dem letzten Vorschlag auch einen einzelnen neuen", async () => {
    await archiveNotification((await open(1))!.id);
    expect(await open(0)).toBeUndefined();
    expect(await open(1)).toMatchObject({ is_read: 0 });
  });
});
