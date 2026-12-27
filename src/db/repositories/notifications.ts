import { todayIso } from "@/lib/dates";
import { getDb } from "@/db/client";
import { listBudgets } from "@/db/repositories/budgets";
import { STALE_DAYS_SQL } from "@/db/repositories/contracts";
import { getCumulativeSaving } from "@/db/repositories/sparzwecke";
import type { NotificationItem, NotificationPriority, NotificationType } from "@/db/types";
import i18n from "@/i18n";
import { formatEurAlways } from "@/lib/money";
import { listOwnAccountCandidates } from "@/lib/ownAccountDetection";
import { translateCategoryName } from "@/hooks/useCategories";

const t = (key: string, options?: Record<string, unknown>): string =>
  (i18n.t as any)(`benachrichtigungen:messages.${key}`, options);

export async function listNotifications(limit = 50): Promise<NotificationItem[]> {
  const db = await getDb();
  return db.select<NotificationItem[]>(
    "select * from notifications where is_archived = 0 order by created_at desc limit $1",
    [limit],
  );
}

export async function getUnreadNotificationCount(): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ count: number }[]>(
    "select count(*) as count from notifications where is_archived = 0 and is_read = 0",
  );
  return rows[0]?.count ?? 0;
}

export async function markNotificationRead(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("update notifications set is_read = 1 where id = $1", [id]);
}

export async function markAllNotificationsRead(): Promise<void> {
  const db = await getDb();
  await db.execute("update notifications set is_read = 1 where is_archived = 0");
}

/** Von Hand weggeklickt. Eine erledigte Meldung hat dagegen den Wert 1 und darf wiederkommen. */
const DISMISSED = 2;

export async function archiveNotification(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("update notifications set is_archived = $1, created_at = datetime('now') where id = $2", [DISMISSED, id]);
}

/** Zahlen in diesen Meldungen ändern sich ständig, der Anlass bleibt derselbe. */
const COUNTING: NotificationType[] = ["import_reminder", "budget_80", "budget_exceeded"];

/** Was jemand weggeklickt hat, kommt nicht mit der nächsten Prüfung zurück. Budgets beginnen jeden Monat neu. */
async function isDismissed(type: NotificationType, refTable: string | null, refId: number | null, message: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ message: string; days: number; same_month: number }[]>(
    `select message, julianday('now') - julianday(created_at) as days, strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now') as same_month
     from notifications where type = $1 and coalesce(ref_table, '') = $2 and coalesce(ref_id, 0) = $3 and is_archived = $4`,
    [type, refTable ?? "", refId ?? 0, DISMISSED],
  );
  if (!COUNTING.includes(type)) return rows.some((r) => r.message === message);
  return rows.some((r) => (type === "import_reminder" ? r.days < 30 : r.same_month === 1));
}

/** Die Anzahl in einer Meldung wie „6 mögliche Umbuchungen“. „Eine mögliche Umbuchung“ kommt ohne Ziffer aus. */
function countIn(message: string): number {
  return Number(/\d+/.exec(message)?.[0] ?? 1);
}

/** Weggeklickt bleibt weggeklickt, solange nichts dazukommt. Die gemerkte Zahl sinkt mit, damit der nächste Fund wieder auffällt. */
async function isDismissedCount(type: NotificationType, count: number, message: string): Promise<boolean> {
  const db = await getDb();
  const [last] = await db.select<{ id: number; message: string }[]>(
    "select id, message from notifications where type = $1 and ref_table = 'summary' and is_archived = $2 order by id desc limit 1",
    [type, DISMISSED],
  );
  if (!last || count > countIn(last.message)) return false;
  await db.execute("update notifications set message = $1 where id = $2", [message, last.id]);
  return true;
}

export async function createOrUpdateNotification(input: {
  type: NotificationType;
  ref_table?: string | null;
  ref_id?: number | null;
  message: string;
  priority?: NotificationPriority;
  /** Wie viele Funde die Meldung zusammenfasst. Weniger als zuvor heißt: Jemand hat etwas erledigt, das ist nichts Neues. */
  count?: number;
}): Promise<void> {
  const db = await getDb();
  const priority = input.priority ?? "info";
  const refTable = input.ref_table ?? null;
  const refId = input.ref_id ?? null;

  // Use conflict resolution or manual upsert for partial index
  const existing = await db.select<{ id: number; message: string }[]>(
    `select id, message from notifications
     where type = $1 
       and coalesce(ref_table, '') = coalesce($2, '') 
       and coalesce(ref_id, 0) = coalesce($3, 0) 
       and is_archived = 0`,
    [input.type, refTable ?? "", refId ?? 0],
  );

  if (existing.length > 0) {
    // Nur eine echte Änderung macht die Meldung wieder neu, nicht jede Prüfung.
    if (existing[0].message === input.message) return;
    if (input.count !== undefined && input.count < countIn(existing[0].message)) {
      await db.execute("update notifications set message = $1 where id = $2", [input.message, existing[0].id]);
      return;
    }
    await db.execute(
      "update notifications set message = $1, priority = $2, created_at = datetime('now'), is_read = 0 where id = $3",
      [input.message, priority, existing[0].id],
    );
  } else {
    if (input.count !== undefined ? await isDismissedCount(input.type, input.count, input.message) : await isDismissed(input.type, refTable, refId, input.message)) return;
    const inserted = await db.execute(
      `insert into notifications (type, ref_table, ref_id, message, priority) 
       values ($1, $2, $3, $4, $5) on conflict do nothing`,
      [input.type, refTable, refId, input.message, priority],
    );
    // Zwei gleichzeitige Prüfungen (z. B. Start und Abruf) finden denselben Anlass: nur eine meldet ihn.
    if (inserted.rowsAffected === 0) return;
    await triggerOsNotification(input.type, input.message, priority);
  }
}

async function triggerOsNotification(type: NotificationType, message: string, priority: NotificationPriority) {
  try {
    const { isPermissionGranted, requestPermission, sendNotification } = await import("@tauri-apps/plugin-notification");
    const { getSetting } = await import("@/db/repositories/settings");
    
    // Check global level
    const level = await getSetting("notification_level");
    if (level === "none") return;
    if (level === "critical" && priority !== "critical") return;
    if (level === "warning" && priority === "info") return;

    // Check specific toggles
    if (type === "transfer_detected") {
      const wantTransfer = await getSetting("notify_transfer_detected");
      if (wantTransfer === "0") return;
    }
    if (type === "contract_detected") {
      const wantContract = await getSetting("notify_contract_detected");
      if (wantContract === "0") return;
    }

    let permissionGranted = await isPermissionGranted();
    if (!permissionGranted) {
      const permission = await requestPermission();
      permissionGranted = permission === 'granted';
    }

    if (permissionGranted) {
      sendNotification({ title: i18n.t("benachrichtigungen:osNotificationTitle"), body: message });
    }
  } catch (e) {
    console.warn("Failed to send OS notification", e);
  }
}

function notificationKey(type: NotificationType, refTable: string | null, refId: number | null): string {
  return `${type}:${refTable ?? ""}:${refId ?? ""}`;
}

/** Legt eine Benachrichtigung nur an, wenn noch keine (nicht archivierte) für denselben Typ+Bezug existiert. */
async function notifyOnceIfNew(input: {
  type: NotificationType;
  ref_table?: string | null;
  ref_id?: number | null;
  message: string;
  priority?: NotificationPriority;
}): Promise<void> {
  const db = await getDb();
  const existing = await db.select<{ id: number; message: string }[]>(
    `select id, message from notifications
     where type = $1
       and coalesce(ref_table, '') = coalesce($2, '')
       and coalesce(ref_id, 0) = coalesce($3, 0)
       and is_archived = 0`,
    [input.type, input.ref_table ?? "", input.ref_id ?? 0],
  );
  if (existing.length > 0) return;
  await createOrUpdateNotification(input);
}

/** Archiviert automatisch alle nicht mehr gültigen Benachrichtigungen der übergebenen Typen (behobene Ursache). */
async function autoArchiveResolved(types: NotificationType[], stillValidKeys: Set<string>): Promise<void> {
  const db = await getDb();
  const placeholders = types.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await db.select<{ id: number; type: NotificationType; ref_table: string | null; ref_id: number | null }[]>(
    `select id, type, ref_table, ref_id from notifications where is_archived = 0 and type in (${placeholders})`,
    types,
  );
  for (const row of rows) {
    if (!stillValidKeys.has(notificationKey(row.type, row.ref_table, row.ref_id))) {
      await db.execute("update notifications set is_archived = 1 where id = $1", [row.id]);
    }
  }
}

export async function checkSystemNotifications(): Promise<void> {
  const db = await getDb();
  const stillValid = new Set<string>();
  const markValid = (type: NotificationType, refTable: string | null, refId: number | null) =>
    stillValid.add(notificationKey(type, refTable, refId));

  // 1. Import Reminders
  const settings = await db.select<{ key: string; value: string }[]>("select key, value from settings");
  const reminderDaysSetting = settings.find((s) => s.key === "import_reminder_days")?.value;
  const reminderDays = parseInt(reminderDaysSetting ?? "30", 10);

  if (reminderDays > 0) {
    const assets = await db.select<{ id: number; name: string; last_import_at: string | null }[]>(
      "select id, name, last_import_at from assets where kind = 'account' and is_archived = 0 and is_deleted = 0",
    );

    const now = new Date();
    for (const asset of assets) {
      if (!asset.last_import_at) continue;
      const lastImport = new Date(asset.last_import_at);
      const diffDays = Math.floor((now.getTime() - lastImport.getTime()) / (1000 * 3600 * 24));

      if (diffDays >= reminderDays) {
        await createOrUpdateNotification({
          type: "import_reminder",
          ref_table: "assets",
          ref_id: asset.id,
          message: t("importReminder", { name: asset.name, days: diffDays }),
          priority: "warning",
        });
        markValid("import_reminder", "assets", asset.id);
      }
    }
  }

  // 2. Budgets ab 80 % und überschritten
  for (const b of await listBudgets(todayIso())) {
    if (b.usage < 0.8) continue;
    const over = b.usage >= 1;
    const type = over ? "budget_exceeded" : "budget_80";
    const category = translateCategoryName({ name: b.categoryName, template_key: b.categoryTemplateKey });
    await createOrUpdateNotification({
      type,
      ref_table: "budgets",
      ref_id: b.id,
      message: t(over ? "budgetExceeded" : "budget80", { category, percent: (b.usage * 100).toFixed(0) }),
      priority: over ? "critical" : "warning",
    });
    markValid(type, "budgets", b.id);
  }

  // 3. Saldo-Abweichung (berechneter Saldo vs. zuletzt bestätigter Bankstand)
  const accounts = await db.select<{ id: number; name: string; last_confirmed_balance_cents: number | null }[]>(
    "select id, name, last_confirmed_balance_cents from assets where kind = 'account' and is_deleted = 0 and is_archived = 0",
  );
  for (const acc of accounts) {
    if (acc.last_confirmed_balance_cents === null) continue;
    const anchorRows = await db.select<{ valued_at: string; value_cents: number }[]>(
      "select valued_at, value_cents from value_history where asset_id = $1 and source = 'anchor' order by valued_at desc, id desc limit 1",
      [acc.id],
    );
    const anchor = anchorRows[0];
    if (!anchor) continue;
    const sumRows = await db.select<{ sum_cents: number | null }[]>(
      "select sum(amount_cents) as sum_cents from transactions where is_deleted = 0 and asset_id = $1 and booking_date > $2",
      [acc.id, anchor.valued_at],
    );
    const calculated = anchor.value_cents + (sumRows[0]?.sum_cents ?? 0);
    const diff = calculated - acc.last_confirmed_balance_cents;
    if (Math.abs(diff) >= 1) {
      await createOrUpdateNotification({
        type: "balance_mismatch",
        ref_table: "assets",
        ref_id: acc.id,
        message: t("balanceMismatch", { name: acc.name, calculated: formatEurAlways(calculated), confirmed: formatEurAlways(acc.last_confirmed_balance_cents) }),
        priority: "warning",
      });
      markValid("balance_mismatch", "assets", acc.id);
    }
  }

  // 4. Fehlgeschlagene Importe (einmalige Ereignisse, kein Auto-Archiv)
  const failedImports = await db.select<{ id: number; filename: string; error_message: string | null; asset_name: string }[]>(
    `select i.id, i.filename, i.error_message, a.name as asset_name
     from imports i
     join assets a on a.id = i.asset_id
     where i.status = 'failed'
     order by i.created_at desc limit 20`,
  );
  for (const imp of failedImports) {
    await notifyOnceIfNew({
      type: "import_failed",
      ref_table: "imports",
      ref_id: imp.id,
      message: t("importFailed", { asset: imp.asset_name, filename: imp.filename, error: imp.error_message ?? t("importFailedUnknownError") }),
      priority: "critical",
    });
  }

  // 5. Verträge: neu erkannt / Preisänderung / beendet
  const contracts = await db.select<{
    id: number;
    name: string;
    status: string;
    current_amount_cents: number;
    previous_amount_cents: number | null;
    is_dismissed: number;
    just_ended: number;
  }[]>(
    // Nur wenn Thesarium den Vertrag noch laufend kannte. Beim ersten Import liegt manches seit Jahren zurück.
    `select c.id, c.name, c.status, c.current_amount_cents, c.previous_amount_cents, c.is_dismissed,
       (julianday(c.detected_at) - julianday(p.last) < p.patience and julianday('now') - julianday(p.last) between p.patience and p.patience + 60) as just_ended
     from contracts c
     left join (select t.contract_id, max(t.booking_date) as last, ${STALE_DAYS_SQL} as patience
                from transactions t join contracts c on c.id = t.contract_id where t.is_deleted = 0 group by t.contract_id) p on p.contract_id = c.id
     where c.is_deleted = 0`,
  );
  for (const c of contracts) {
    if (c.is_dismissed) continue;
    if (c.status === "price_changed") {
      const from = c.previous_amount_cents !== null ? formatEurAlways(c.previous_amount_cents) : "?";
      const to = formatEurAlways(c.current_amount_cents);
      await createOrUpdateNotification({
        type: "price_change",
        ref_table: "contracts",
        ref_id: c.id,
        message: t("priceChange", { name: c.name, from, to }),
        priority: "warning",
      });
      markValid("price_change", "contracts", c.id);
    } else if (c.status === "ended" && c.just_ended === 1) {
      markValid("contract_ended", "contracts", c.id);
      await notifyOnceIfNew({
        type: "contract_ended",
        ref_table: "contracts",
        ref_id: c.id,
        message: t("contractEnded", { name: c.name }),
        priority: "info",
      });
    }
  }

  // 6. Eine Meldung für alle neuen Verträge und eine für alle möglichen Umbuchungen, statt je Fund eine
  const newContracts = contracts.filter((c) => !c.is_dismissed && c.status === "detected").length;
  const suggested = await db.select<{ count: number }[]>(
    `select count(*) as count from transactions t
     where t.is_deleted = 0 and t.is_transfer = 1 and t.transfer_status = 'suggested' and (t.transfer_pair_id is null or t.amount_cents < 0)`,
  );
  for (const [type, key, count] of [
    ["contract_detected", "contractsDetected", newContracts],
    ["transfer_detected", "transfersDetected", suggested[0]?.count ?? 0],
  ] as const) {
    if (count === 0) {
      // Alles erledigt: Was danach gefunden wird, ist wieder neu.
      await db.execute("update notifications set is_archived = 1 where type = $1 and ref_table = 'summary' and is_archived = $2", [type, DISMISSED]);
      continue;
    }
    // Der feste Bezug verhindert Doppelte, wenn zwei Prüfungen gleichzeitig laufen: null wäre für den Index nie gleich.
    await createOrUpdateNotification({ type, ref_table: "summary", ref_id: 0, message: t(key, { count }), priority: "info", count });
    markValid(type, "summary", 0);
  }

  // 7. Kontonummern auf den eigenen Namen, die noch zu keinem Konto gehören
  const ownAccounts = await listOwnAccountCandidates(db);
  if (ownAccounts.length > 0) {
    await createOrUpdateNotification({ type: "own_account_suggestion", ref_table: "summary", ref_id: 0, message: t("ownAccounts", { count: ownAccounts.length, name: ownAccounts[0].name }), priority: "info" });
    markValid("own_account_suggestion", "summary", 0);
  }

  // 8. Sparzweck-Ziel erreicht
  const sparzwecke = await db.select<{ id: number; name: string; target_cents: number | null }[]>(
    "select id, name, target_cents from sparzwecke where is_deleted = 0 and target_cents is not null",
  );
  for (const s of sparzwecke) {
    if (!s.target_cents) continue;
    const cumulative = await getCumulativeSaving(s.id);
    if (cumulative >= s.target_cents) {
      await createOrUpdateNotification({
        type: "sparzweck_reached",
        ref_table: "sparzwecke",
        ref_id: s.id,
        message: t("sparzweckReached", { name: s.name, amount: formatEurAlways(cumulative), target: formatEurAlways(s.target_cents) }),
        priority: "info",
      });
      markValid("sparzweck_reached", "sparzwecke", s.id);
    }
  }

  // Auto-Archiv: Benachrichtigungen, deren Ursache seit dem letzten Lauf behoben wurde
  await autoArchiveResolved(
    [
      "import_reminder",
      "budget_80",
      "budget_exceeded",
      "balance_mismatch",
      "contract_detected",
      "price_change",
      "contract_ended",
      "own_account_suggestion",
      "transfer_detected",
      "sparzweck_reached",
    ],
    stillValid,
  );
}
