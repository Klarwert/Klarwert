import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { archiveNotification, checkSystemNotifications, listNotifications } from "@/db/repositories/notifications";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { dismissOwnAccount, listOwnAccountCandidates } from "./ownAccountDetection";

const OWN_IBAN = "DE89370400440532013000";
const OTHER_IBAN = "GB82WEST12345698765432";

async function insert(counterparty: string, iban: string, date: string) {
  const db = await getDb();
  await db.execute(
    "insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, extra_fields_json, fingerprint) values (1, $1, $2, 'Sparen', -10000, 'import', $3, $1 || $2)",
    [date, counterparty, JSON.stringify({ recipient_iban: iban })],
  );
}

beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
  const db = await getDb();
  await db.execute("insert into assets (id, name, kind, account_type) values (1, 'Giro', 'account', 'giro')");
  await db.execute("insert into persons (name) values ($1)", ["Max Mustermann"]);
  for (const date of ["2026-01-02", "2026-02-02"]) {
    await insert("MUSTERMANN, MAX", "DE89 3704 0044 0532 0130 00", date);
    await insert("Vermieterin Beispiel", OTHER_IBAN, date);
  }
});

const own = async () => (await listNotifications()).filter((n) => n.type === "own_account_suggestion");

describe("Konten auf den eigenen Namen", () => {
  beforeEach(async () => {
    await (await getDb()).execute("delete from dismissed_own_ibans where 1 = $1", [1]);
  });

  it("schlägt nur Kontonummern mit eigenem Namen vor und nennt die Buchungen", async () => {
    const candidates = await listOwnAccountCandidates(await getDb());
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ iban: OWN_IBAN, name: "MUSTERMANN, MAX" });
    expect(candidates[0].bookings.map((b) => [b.booking_date, b.purpose, b.account])).toEqual([
      ["2026-02-02", "Sparen", "Giro"],
      ["2026-01-02", "Sparen", "Giro"],
    ]);
  });

  it("fasst alles in einer Meldung zusammen, die nach „Nicht meins“ verschwindet", async () => {
    await checkSystemNotifications();
    expect(await own()).toHaveLength(1);
    await dismissOwnAccount(OWN_IBAN, await getDb());
    expect(await listOwnAccountCandidates(await getDb())).toEqual([]);
    await checkSystemNotifications();
    expect(await own()).toEqual([]);
  });

  it("kommt nicht wieder, wenn sie weggeklickt wurde", async () => {
    await checkSystemNotifications();
    const [item] = await own();
    await archiveNotification(item.id);
    await checkSystemNotifications();
    expect(await own()).toEqual([]);
  });
});

describe("Beendete Verträge", () => {
  it("meldet nur, was Thesarium noch laufend kannte", async () => {
    const db = await getDb();
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    for (const [id, name, detected, last] of [
      [101, "Gerade beendet", day(200), day(130)],
      [102, "Beim Import schon vorbei", day(1), day(130)],
      [103, "Lange her", day(900), day(700)],
    ] as const) {
      await db.execute("insert into contracts (id, name, current_amount_cents, interval, status, detected_at) values ($1, $2, -1000, 'monthly', 'ended', $3)", [id, name, detected]);
      await db.execute("insert into transactions (asset_id, booking_date, counterparty, amount_cents, source, contract_id, fingerprint) values (1, $1, $2, -1000, 'import', $3, $1 || $2)", [last, name, id]);
    }
    await checkSystemNotifications();
    const messages = (await listNotifications()).filter((n) => n.type === "contract_ended").map((n) => n.ref_id);
    expect(messages).toEqual([101]);
  });
});
