import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { getCategoryIdByTemplateKey } from "@/db/repositories/categories";
import { confirmContracts, createManualContract, deleteContract, generateRuleForContract, undoConfirmContracts, updateContract } from "@/db/repositories/contracts";
import { listRules } from "@/db/repositories/rules";
import type { Contract } from "@/db/types";
import { detectRecurringPatterns } from "@/lib/contractDetection";
import { contractTemplate } from "@/lib/contractTemplate";
import { runPipelineForTransactions } from "@/lib/pipeline";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

let giro = 0;

beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

/** Jeder Test beginnt leer. Der Name verhindert, dass alte Verträge als „vom Nutzer gelöscht“ zählen. */
beforeEach(async () => {
  const db = await getDb();
  for (const table of ["rules", "transactions", "contracts", "recurring_payments"]) await db.execute(`update ${table} set is_deleted = 1`);
  await db.execute("update contracts set name = '-', sender = null");
  giro = await createAsset({ name: "Alltag", kind: "account", account_type: "giro", owner_ids: [] });
});

interface Extra {
  purpose?: string;
  manual?: string;
}

async function book(date: string, counterparty: string, cents: number, { purpose, manual }: Extra = {}): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    "insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, category_id, categorization_source) values ($1, $2, $3, $4, $5, 'import', $6, $7, $8)",
    [giro, date, counterparty, purpose ?? null, cents, `${date}|${cents}|${counterparty}|${purpose}`, manual ? await getCategoryIdByTemplateKey(manual) : null, manual ? "manual" : "none"],
  );
  return result.lastInsertId as number;
}

/** Wie nach einem Import: erst zuordnen, dann Verträge suchen. */
async function process(ids: number[]) {
  await runPipelineForTransactions(ids);
  await detectRecurringPatterns(giro);
}

const contracts = async () => (await getDb()).select<Contract[]>("select * from contracts where is_deleted = 0 order by id");
const linked = async (contractId: number) => (await (await getDb()).select<{ id: number }[]>("select id from transactions where contract_id = $1 order by id", [contractId])).map((r) => r.id);
const categoryKey = async (id: number) =>
  (await (await getDb()).select<{ key: string }[]>("select c.template_key as key from transactions t join categories c on c.id = t.category_id where t.id = $1", [id]))[0]?.key;

const SALARY = [310_000, 298_050, 332_110, 310_000, 595_000, 310_000];
const day = (month: number, dayOfMonth = 28) => `2026-${String(month).padStart(2, "0")}-${dayOfMonth}`;
const salaries = (extra?: (month: number) => Extra) => Promise.all(SALARY.map((cents, i) => book(day(i + 1), "Muster Maschinenbau GmbH", cents, extra?.(i + 1))));

describe("Gehalt als Vertrag", () => {
  it("wird erkannt, obwohl Betrag und Verwendungszweck jeden Monat anders sind", async () => {
    const ids = await salaries((month) => ({ purpose: `LOHN / GEHALT 0${month}/26 PNR ${month * 7919}` }));
    await process(ids);
    const [contract, ...rest] = await contracts();
    expect(rest).toEqual([]);
    expect(contract).toMatchObject({ name: "Muster Maschinenbau GmbH", interval: "monthly", status: "detected", current_amount_cents: 310_000, amount_tolerance_percent: 100 });
    expect(await linked(contract.id)).toEqual(ids);
  });

  it("wird auch erkannt, wenn man es selbst eingeordnet hat, und behält diese Kategorie", async () => {
    const ids = await salaries(() => ({ manual: "einnahmen.gehalt" }));
    await process(ids);
    const [contract] = await contracts();
    expect(await linked(contract.id)).toEqual(ids);
    const rows = await (await getDb()).select<{ source: string }[]>("select distinct categorization_source as source from transactions where contract_id = $1", [contract.id]);
    expect(rows).toEqual([{ source: "manual" }]);
  });

  it("ohne das Wort Gehalt genügt der feste Rhythmus von einer Firma", async () => {
    const ids = await salaries();
    await process(ids);
    expect(await contracts()).toHaveLength(1);
    expect(await categoryKey(ids[0])).toBe("einnahmen.gehalt");
  });

  it("nimmt neue Zahlungen auf, meldet keine Preisänderung und lässt Reisekosten außen vor", async () => {
    await process(await salaries(() => ({ purpose: "Gehalt" })));
    const expenses = await book("2026-07-09", "Muster Maschinenbau GmbH", 8_450, { purpose: "Reisekosten Juni" });
    const next = await book("2026-07-28", "MUSTER MASCHINENBAU", 351_200, { purpose: "Gehalt Juli" });
    await process([expenses, next]);
    const [contract, ...rest] = await contracts();
    expect(rest).toEqual([]);
    expect(contract).toMatchObject({ status: "detected", previous_amount_cents: null });
    const ids = await linked(contract.id);
    expect(ids).toContain(next);
    expect(ids).not.toContain(expenses);
  });

  it("kommt nach dem Löschen nicht von selbst zurück", async () => {
    await process(await salaries(() => ({ purpose: "Gehalt" })));
    await deleteContract((await contracts())[0].id);
    await detectRecurringPatterns(giro);
    expect(await contracts()).toEqual([]);
  });
});

describe("Andere Verträge", () => {
  it("Einkäufe bei einem Händler werden kein Vertrag, nur weil sie sich häufen", async () => {
    const ids: number[] = [];
    for (let month = 1; month <= 6; month += 1) for (const [d, cents] of [[4, 2_390], [13, 8_999], [22, 1_549]]) ids.push(await book(day(month, d + 10 > 28 ? 27 : d + 10), "Beispielversand", -(cents + month * 731)));
    await process(ids);
    expect(await contracts()).toEqual([]);
  });

  it("jeden Monat gleich viel Bargeld abzuheben ist kein Vertrag", async () => {
    await process(await Promise.all([1, 2, 3, 4].map((month) => book(day(month, 12), "Geldautomat Hauptstr. 1", -10_000))));
    expect(await contracts()).toEqual([]);
  });

  it("ein teureres Abo bleibt ein Vertrag und meldet den neuen Preis", async () => {
    const ids = await Promise.all([1, 2, 3, 4].map((month) => book(day(month, 12), "Streamingdienst Muster", -1_299, { purpose: "Abo" })));
    await process(ids);
    const later = await book(day(5, 12), "Streamingdienst Muster", -1_499, { purpose: "Abo" });
    await process([later]);
    const [contract, ...rest] = await contracts();
    expect(rest).toEqual([]);
    expect(contract).toMatchObject({ status: "price_changed", previous_amount_cents: -1_299, current_amount_cents: -1_499, amount_tolerance_percent: 5 });
    expect(await linked(contract.id)).toContain(later);
  });

  it("war der Preis schon beim ersten Import gestiegen, ist es trotzdem ein Vertrag mit festem Betrag", async () => {
    const ids = await Promise.all([999, 999, 999, 999, 1_299, 1_299].map((cents, i) => book(day(i + 1, 12), "Streamingdienst Muster", -cents, { purpose: "Abo" })));
    await process(ids);
    expect(await contracts()).toMatchObject([{ current_amount_cents: -1_299, amount_tolerance_percent: 5 }]);
  });

  it("umbenannte Verträge finden ihre Buchungen weiterhin", async () => {
    await process(await Promise.all([1, 2, 3].map((month) => book(day(month, 12), "Studio Beispiel", -2_990, { purpose: "Beitrag" }))));
    const [{ id }] = await contracts();
    await updateContract(id, { name: "Training", status: "confirmed" });
    const next = await book(day(4, 12), "Studio Beispiel", -2_990, { purpose: "Beitrag" });
    await runPipelineForTransactions([next]);
    expect(await linked(id)).toContain(next);
  });
});

describe("Mehrere Buchungen bei derselben Firma", () => {
  const months = [1, 2, 3, 4, 5, 6];

  it("zwei Versicherungen am selben Tag bleiben zwei Verträge", async () => {
    const car: number[] = [];
    for (const month of months) {
      car.push(await book(day(month, 11), "Beispiel Versicherung AG", -8_000, { purpose: "Beitrag Kfz-Versicherung", manual: "mobilitaet.kfz_versicherung" }));
      await book(day(month, 11), "Beispiel Versicherung AG", -5_000, { purpose: "Beitrag Hausrat", manual: "versicherung.hausratversicherung" });
    }
    const template = await contractTemplate([car[2]]);
    expect(template).toMatchObject({ amountCents: -8_000, varies: false });
    expect([...(template?.transactionIds ?? [])].sort((a, b) => a - b)).toEqual(car);
    await detectRecurringPatterns(giro);
    expect((await contracts()).map((c) => c.current_amount_cents).sort()).toEqual([-5_000, -8_000]);
  });

  it("eine Nachzahlung neben dem Abschlag verändert den Vertrag nicht", async () => {
    const amounts = [9_000, 9_000, 9_000, 11_000, 11_000, 9_500];
    for (const month of months) await book(day(month, 11), "Stadtwerke Beispiel", -amounts[month - 1], { purpose: `Abschlag ${month} ${month * 7919}`, manual: "wohnen.strom" });
    const extra = await book(day(3, 15), "Stadtwerke Beispiel", -31_000, { purpose: "Jahresabrechnung", manual: "wohnen.strom" });
    await detectRecurringPatterns(giro);
    const [contract, ...rest] = await contracts();
    expect(rest).toEqual([]);
    expect(contract).toMatchObject({ interval: "monthly", amount_tolerance_percent: 100, current_amount_cents: -9_250 });
    expect(await linked(contract.id)).not.toContain(extra);
  });

  it("ein einzelner Einkauf ist kein neuer Preis des Abos", async () => {
    await process(await Promise.all([1, 2, 3].map((month) => book(day(month, 12), "Beispielversand", -899, { purpose: "Prime Mitgliedschaft 4711" }))));
    const purchase = await book(day(4, 10), "Beispielversand", -1_049, { purpose: "305-1234 Marktplatz Bestellung" });
    await process([purchase]);
    const fee = await book(day(4, 12), "Beispielversand", -899, { purpose: "Prime Mitgliedschaft 4712" });
    await process([fee]);
    const [contract] = await contracts();
    expect(contract).toMatchObject({ status: "detected", current_amount_cents: -899 });
    expect(await linked(contract.id)).toContain(fee);
    expect(await linked(contract.id)).not.toContain(purchase);
  });
});

describe("Käufe über PayPal", () => {
  const PAYPAL = "PayPal (Europe) S.a.r.l. et Cie., S.C.A.";

  it("jeden Monat irgendein Einkauf ist kein Vertrag", async () => {
    const first = await book(day(1, 12), PAYPAL, -2_000, { manual: "lebenshaltung.handy" });
    const rest = [await book(day(2, 11), PAYPAL, -3_499), await book(day(3, 12), PAYPAL, -2_750), await book(day(4, 13), PAYPAL, -4_120)];
    await process([first, ...rest]);
    expect(await contracts()).toEqual([]);
    expect(await categoryKey(rest[2])).toBeUndefined();
  });

  it("ein Abo sammelt keine Käufe in anderen Läden ein, auch nicht über seine Regel", async () => {
    const purpose = (shop: string, month: number) => `PP.4711.PP . ${shop}, Ihr Einkauf bei ${shop} ${month}00${month}234567`;
    const category = await getCategoryIdByTemplateKey("shopping_unterhaltung.tv_video_musik");
    await process(await Promise.all([1, 2, 3].map((month) => book(day(month, 12), PAYPAL, -1_299, { purpose: purpose("Streaming Muster", month) }))));
    const [contract] = await contracts();
    expect(contract.name).toBe("Streaming Muster");
    await updateContract(contract.id, { name: "Filme", category_id: category, status: "confirmed" });

    const others = [await book(day(4, 10), PAYPAL, -1_320, { purpose: purpose("Schuhladen Beispiel", 4) }), await book(day(4, 11), PAYPAL, -1_250), await book(day(4, 12), PAYPAL, -1_299, { purpose: purpose("Buchladen Beispiel", 4) })];
    const next = await book(day(4, 13), PAYPAL, -1_299, { purpose: purpose("Streaming Muster", 4) });
    await process([...others, next]);
    expect(await linked(contract.id)).toContain(next);
    for (const id of others) {
      expect(await linked(contract.id)).not.toContain(id);
      expect(await categoryKey(id)).not.toBe("shopping_unterhaltung.tv_video_musik");
    }
  });
});

describe("Was der Nutzer entschieden hat, bleibt", () => {
  const club = (cents = -2_990) => Promise.all([1, 2, 3].map((month) => book(day(month, 12), "Studio Beispiel", cents, { purpose: "Beitrag" })));

  it("Speichern ändert von Hand gewählte Kategorien nicht", async () => {
    const [sport, donation] = ["freizeit_hobbies_soziales.sport_fitness", "freizeit_hobbies_soziales.kirche_spende"];
    const ids = await club();
    const own = await book(day(4, 12), "Studio Beispiel", -2_990, { purpose: "Beitrag", manual: donation });
    await process([...ids, own]);
    const [{ id }] = await contracts();
    await updateContract(id, { category_id: await getCategoryIdByTemplateKey(sport) });
    expect(await categoryKey(ids[0])).toBe(sport);
    expect(await categoryKey(own)).toBe(donation);

    // Nur die Kündigungsfrist geändert: Das Fenster schickt die Kategorie trotzdem mit.
    await (await getDb()).execute("update transactions set category_id = $1 where id = $2", [await getCategoryIdByTemplateKey(donation), ids[0]]);
    await updateContract(id, { category_id: await getCategoryIdByTemplateKey(sport), cancel_by: "2026-12-01" });
    expect(await categoryKey(ids[0])).toBe(donation);
  });

  it("Buchungen auf einem anderen Konto beenden keinen Vertrag", async () => {
    await process(await club());
    const [{ id }] = await contracts();
    await updateContract(id, { status: "confirmed" });
    const db = await getDb();
    const card = await createAsset({ name: "Karte", kind: "account", account_type: "kreditkarte", owner_ids: [] });
    await db.execute("insert into transactions (asset_id, booking_date, counterparty, amount_cents, source, fingerprint) values ($1, '2026-12-20', 'Laden', -500, 'import', 'karte')", [card]);
    await detectRecurringPatterns(card);
    expect(await contracts()).toMatchObject([{ id, status: "confirmed" }]);
  });

  it("ein bestätigter Vertrag ist nach einer Pause wieder bestätigt", async () => {
    await process(await club());
    const [{ id }] = await contracts();
    await updateContract(id, { status: "confirmed" });
    await process([await book("2026-09-01", "Laden", -500)]);
    expect(await contracts()).toMatchObject([{ status: "suggested_ended" }]);
    await process([await book("2026-08-30", "Studio Beispiel", -2_990, { purpose: "Beitrag" })]);
    expect(await contracts()).toMatchObject([{ status: "confirmed" }]);
  });

  it("umbenannt und dann gelöscht kommt nicht wieder", async () => {
    await process(await club());
    const [{ id }] = await contracts();
    await updateContract(id, { name: "Training" });
    await deleteContract(id);
    await detectRecurringPatterns(giro);
    expect(await contracts()).toEqual([]);
  });
});

describe("Vertrag aus einer Buchung", () => {
  it("nimmt Name, Rhythmus, üblichen Betrag und alle Buchungen des Absenders", async () => {
    const ids = await salaries();
    const template = await contractTemplate([ids[2]]);
    expect(template).toMatchObject({ name: "Muster Maschinenbau GmbH", interval: "monthly", amountCents: 310_000, varies: true });
    expect([...(template?.transactionIds ?? [])].sort((a, b) => a - b)).toEqual(ids);
  });

  it("trennt ein Abo von Einkäufen beim selben Händler, auch in der Regel dazu", async () => {
    const category = await getCategoryIdByTemplateKey("shopping_unterhaltung.tv_video_musik");
    const prime = await Promise.all([1, 2, 3].map((month) => book(day(month, 12), "Beispielversand", -899)));
    for (const [month, cents] of [[1, 4_250], [1, 1_999], [2, 7_810], [3, 2_340]]) await book(day(month, 20), "Beispielversand", -cents);
    const template = await contractTemplate([prime[1]]);
    expect(template).toMatchObject({ varies: false, amountCents: -899 });
    expect([...(template?.transactionIds ?? [])].sort((a, b) => a - b)).toEqual(prime);

    const id = await createManualContract("Prime", "monthly", category, prime, -899);
    await generateRuleForContract(id);
    const rule = (await listRules()).find((r) => r.source_contract_id === id);
    expect(rule?.groups[0].conditions.map((c) => [c.field, c.operator, c.value])).toEqual([["counterparty", "contains", "Beispielversand"], ["amount", "approx", "-8,99"]]);
    const purchase = await book("2026-04-20", "Beispielversand", -3_333);
    await runPipelineForTransactions([purchase]);
    expect(await categoryKey(purchase)).toBeUndefined();
  });

  it("eine einzelne Buchung gilt als monatlich", async () => {
    const id = await book("2026-03-01", "Neuer Anbieter", -1_990);
    expect(await contractTemplate([id])).toMatchObject({ interval: "monthly", varies: false, amountCents: -1_990, transactionIds: [id] });
  });
});

describe("Zusammen bestätigen", () => {
  const abo = (name: string, cents: number) => Promise.all([1, 2, 3].map((month) => book(day(month, 12), name, cents, { purpose: "Abo" })));
  const statuses = async () => Object.fromEntries((await contracts()).map((c) => [c.name, c.status]));

  it("bestätigt alle neu erkannten und legt je Vertrag eine Regel an, wie beim Speichern im Fenster", async () => {
    await process([...(await abo("Streamingdienst Muster", -1_299)), ...(await abo("Studio Beispiel", -2_990))]);
    const ids = (await contracts()).map((c) => c.id);
    const confirmed = await confirmContracts(ids, "detected");
    expect(confirmed.map((c) => c.id)).toEqual(ids);
    expect(await statuses()).toEqual({ "Streamingdienst Muster": "confirmed", "Studio Beispiel": "confirmed" });
    expect((await listRules()).map((r) => r.source_contract_id).sort()).toEqual([...ids].sort());
    // Ein zweiter Klick ändert nichts mehr.
    expect(await confirmContracts(ids, "detected")).toEqual([]);
    expect(await listRules()).toHaveLength(2);
  });

  it("lässt einen Vertrag offen, dessen Preis sich inzwischen geändert hat", async () => {
    await process([...(await abo("Streamingdienst Muster", -1_299)), ...(await abo("Studio Beispiel", -2_990))]);
    const seen = await contracts();
    await process([await book(day(4, 12), "Studio Beispiel", -3_490, { purpose: "Abo" })]);
    expect(await confirmContracts(seen.map((c) => c.id), "detected")).toHaveLength(1);
    expect(await statuses()).toEqual({ "Streamingdienst Muster": "confirmed", "Studio Beispiel": "price_changed" });

    const changed = (await contracts()).find((c) => c.status === "price_changed")!;
    expect(await confirmContracts([changed.id], "price_changed")).toHaveLength(1);
    expect(await statuses()).toMatchObject({ "Studio Beispiel": "confirmed" });
  });

  it("lässt sich samt neuer Regeln zurücknehmen, ältere Regeln bleiben", async () => {
    await process([...(await abo("Streamingdienst Muster", -1_299)), ...(await abo("Studio Beispiel", -2_990))]);
    const [first, second] = await contracts();
    await generateRuleForContract(first.id);
    const confirmed = await confirmContracts([first.id, second.id], "detected");
    await undoConfirmContracts(confirmed, "detected");
    expect(Object.values(await statuses())).toEqual(["detected", "detected"]);
    expect((await listRules()).map((r) => r.source_contract_id)).toEqual([first.id]);
  });
});
