import { getDashboardKpis } from "@/db/repositories/dashboard";
import { beforeAll, describe, it, expect } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { runMigrations } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { createPerson } from "@/db/repositories/persons";
import { addPersonAlias } from "@/db/repositories/personAliases";
import { learnIbans, rescanTransfersAndSavings, runPipelineForTransactions } from "@/lib/pipeline";
import { detectRecurringPatterns } from "@/lib/contractDetection";
import { alwaysTreatAs } from "@/lib/transactionKind";
import { confirmTransferPair, dismissTransferPair, getTransaction } from "@/db/repositories/transactions";
import { runImport, detectAmountChanges } from "@/lib/import/runImport";
import { createSparzweck, getCumulativeSaving } from "@/db/repositories/sparzwecke";
import { createMerchant, addMerchantAlias } from "@/db/repositories/merchants";
import { createCategory } from "@/db/repositories/categories";
import { createMerchantRule } from "@/db/repositories/rules";

/**
 * Echte Integrationstests gegen eine echte SQLite-Engine (node:sqlite, siehe
 * src/test/sqliteTestDb.ts) statt gegen den in Node nicht verfügbaren Tauri-SQL-Plugin.
 * Deckt genau die Fehlerklasse ab, die reine Unit-Tests auf isolierten Funktionen nicht
 * fangen: "UI/Repository sieht im Code richtig aus, aber die Verdrahtung über mehrere
 * Tabellen/Schritte hinweg funktioniert nicht" (siehe CLAUDE.md-Historie).
 */
beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

async function insertRawTransaction(input: {
  asset_id: number;
  booking_date: string;
  counterparty: string;
  amount_cents: number;
  purpose?: string;
  extra_fields_json?: string | null;
  source?: string;
}): Promise<number> {
  const db = await getDb();
  const fingerprint = `${input.booking_date}|${input.amount_cents}|${input.counterparty.toLowerCase()}`;
  const result = await db.execute(
    `insert into transactions
      (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, extra_fields_json)
     values ($1, $2, $3, $8, $4, $5, $6, $7)`,
    [
      input.asset_id,
      input.booking_date,
      input.counterparty,
      input.amount_cents,
      input.source ?? "import",
      fingerprint,
      input.extra_fields_json ?? null,
      input.purpose ?? null,
    ],
  );
  return result.lastInsertId as number;
}

async function getTransactionRow(id: number) {
  const db = await getDb();
  const rows = await db.select<any[]>("select * from transactions where id = $1", [id]);
  return rows[0];
}

describe("Transfer-Erkennung (Pipeline-Integration)", () => {
  it("Stufe 1 IBAN-Treffer setzt transfer_status='confirmed' direkt, ohne Bestätigung", async () => {
    const girokontoId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
    const tagesgeldId = await createAsset({
      name: "Tagesgeld",
      kind: "account",
      account_type: "tagesgeld",
      iban: "DE00 1111 2222 3333 4444 55",
      owner_ids: [],
    });

    const txId = await insertRawTransaction({
      asset_id: girokontoId,
      booking_date: "2024-05-01",
      counterparty: "Eigenes Tagesgeldkonto",
      amount_cents: -50000,
      extra_fields_json: JSON.stringify({ recipient_iban: "DE00111122223333444455" }),
    });

    await runPipelineForTransactions([txId]);

    const tx = await getTransactionRow(txId);
    expect(tx.is_transfer).toBe(1);
    expect(tx.transfer_status).toBe("confirmed");
    void tagesgeldId;
  });

  it("eine genau eingetragene Schreibweise macht die Buchung zum Vorschlag, bestätigt sie aber nicht (case-insensitiv)", async () => {
    const girokontoId = await createAsset({ name: "Giro 2", kind: "account", account_type: "giro", owner_ids: [] });
    const personId = await createPerson({ name: "Max Mustermann" });
    await addPersonAlias(personId, "M. Mustermann");
    const base = { asset_id: girokontoId, booking_date: "2024-05-02", amount_cents: -20000 };
    const own = await insertRawTransaction({ ...base, counterparty: "m. mustermann" });
    const sister = await insertRawTransaction({ ...base, counterparty: "E. Mustermann" });

    await runPipelineForTransactions([own, sister]);

    expect(await getTransactionRow(own)).toMatchObject({ is_transfer: 1, transfer_status: "suggested" });
    expect(await getTransactionRow(sister)).toMatchObject({ is_transfer: 0, transfer_status: null });
  });

  it("manuelle Kategorisierung wird von einem erneuten Pipeline-Lauf nie überschrieben", async () => {
    const girokontoId = await createAsset({ name: "Giro 3", kind: "account", account_type: "giro", owner_ids: [] });
    const txId = await insertRawTransaction({
      asset_id: girokontoId,
      booking_date: "2024-05-03",
      counterparty: "Irgendein Laden",
      amount_cents: -1234,
    });
    const db = await getDb();
    await db.execute(
      "update transactions set category_id = null, categorization_source = 'manual' where id = $1",
      [txId],
    );

    await runPipelineForTransactions([txId]);

    const tx = await getTransactionRow(txId);
    expect(tx.categorization_source).toBe("manual");
  });

  it("eine Entnahme vom Sparkonto zurück aufs Girokonto verringert den Sparstand wieder (nicht nur Einzahlungen zählen)", async () => {
    const sparzweckId = await createSparzweck({ name: "Notgroschen", color: "#000000" });
    const girokontoId = await createAsset({ name: "Giro Sparen", kind: "account", account_type: "giro", owner_ids: [] });
    const tagesgeldId = await createAsset({
      name: "Tagesgeld Sparen",
      kind: "account",
      account_type: "tagesgeld",
      owner_ids: [],
      default_sparzweck_id: sparzweckId,
    });

    // Einzahlung: 500 € vom Girokonto aufs Tagesgeldkonto (Gegenbuchungspaar, Stufe 2).
    const depositOut = await insertRawTransaction({
      asset_id: girokontoId,
      booking_date: "2024-06-01",
      counterparty: "Eigenes Tagesgeld",
      amount_cents: -50000,
    });
    const depositIn = await insertRawTransaction({
      asset_id: tagesgeldId,
      booking_date: "2024-06-01",
      counterparty: "Eigenes Giro",
      amount_cents: 50000,
    });
    await runPipelineForTransactions([depositOut, depositIn]);
    expect(await getCumulativeSaving(sparzweckId)).toBe(50000);

    // Entnahme: 200 € zurück vom Tagesgeldkonto aufs Girokonto.
    const withdrawalOut = await insertRawTransaction({
      asset_id: tagesgeldId,
      booking_date: "2024-06-05",
      counterparty: "Eigenes Giro",
      amount_cents: -20000,
    });
    const withdrawalIn = await insertRawTransaction({
      asset_id: girokontoId,
      booking_date: "2024-06-05",
      counterparty: "Eigenes Tagesgeld",
      amount_cents: 20000,
    });
    await runPipelineForTransactions([withdrawalOut, withdrawalIn]);
    expect(await getCumulativeSaving(sparzweckId)).toBe(30000);
  });
});

describe("Händler mit mehreren Regeln (Pipeline-Integration)", () => {
  it("zwei Regeln am selben Händler liefern für zwei unterschiedliche Buchungen zwei unterschiedliche Kategorien", async () => {
    const assetId = await createAsset({ name: "Amazon-Konto", kind: "account", account_type: "giro", owner_ids: [] });
    const streamingCategoryId = await createCategory({ name: "Streaming", color: "#000000" });
    const shoppingCategoryId = await createCategory({ name: "Shopping", color: "#111111" });

    const merchantId = await createMerchant({
      canonical_name: "amazon-test-merchant",
      display_name: "Amazon Test",
      default_category_id: shoppingCategoryId,
      is_builtin: 0,
    });
    await addMerchantAlias({ merchant_id: merchantId, match_type: "name_exact", match_value: "amazon test merchant" });

    // Regel 1 (höhere Priorität, da zuerst angelegt): Verwendungszweck enthält "Prime" -> Streaming.
    await createMerchantRule(merchantId, {
      conditions: [{ field: "purpose", operator: "contains", value: "prime" }],
      category_id: streamingCategoryId,
    });
    // Regel 2 (Fallback ohne Bedingung): sonst -> Shopping.
    await createMerchantRule(merchantId, { conditions: [], category_id: shoppingCategoryId });

    const primeTxId = await insertRawTransaction({
      asset_id: assetId,
      booking_date: "2024-07-01",
      counterparty: "Amazon Test Merchant",
      amount_cents: -1299,
    });
    await getDb().then((db) =>
      db.execute("update transactions set purpose = $1 where id = $2", ["Amazon Prime Mitgliedschaft", primeTxId]),
    );
    const shoppingTxId = await insertRawTransaction({
      asset_id: assetId,
      booking_date: "2024-07-02",
      counterparty: "Amazon Test Merchant",
      amount_cents: -4599,
    });

    await runPipelineForTransactions([primeTxId, shoppingTxId]);

    const primeTx = await getTransactionRow(primeTxId);
    const shoppingTx = await getTransactionRow(shoppingTxId);
    expect(primeTx.category_id).toBe(streamingCategoryId);
    expect(shoppingTx.category_id).toBe(shoppingCategoryId);
    expect(primeTx.category_id).not.toBe(shoppingTx.category_id);
  });
});

describe("Import-Idempotenz (Pipeline-Integration)", () => {
  async function importCsv(assetId: number, rows: string[][], profileId: number | null = null) {
    return runImport({
      assetId,
      filename: "test.csv",
      profileId,
      headers: ["Datum", "Betrag", "Empfaenger", "Verwendungszweck", "Referenz"],
      rows,
      roleToIndex: { date: 0, amount: 1, counterparty: 2, purpose: 3, external_id: 4 },
      dateFormat: "dd.MM.yyyy",
      decimalFormat: "de",
      mode: "upsert",
      currentBalanceInput: 100000,
    });
  }

  it("derselbe Import zweimal hintereinander erzeugt beim zweiten Mal 0 neue Zeilen", async () => {
    const assetId = await createAsset({ name: "Idempotenz-Konto", kind: "account", account_type: "giro", owner_ids: [] });
    const rows = [
      ["01.05.2024", "-10,00", "Rewe", "Einkauf", "REF-001"],
      ["02.05.2024", "-20,00", "Aldi", "Einkauf", "REF-002"],
    ];

    const first = await importCsv(assetId, rows);
    expect(first.status).toBe("success");
    expect(first.rowsNew).toBe(2);

    const second = await importCsv(assetId, rows);
    expect(second.status).toBe("success");
    expect(second.rowsNew).toBe(0);
    expect(second.rowsUpdated).toBe(0);
  });

  it("gleicher external_id mit geänderter Betragsspalte wird erst erkannt (detectAmountChanges), ein reiner Textunterschied löst es nicht aus", async () => {
    const assetId = await createAsset({ name: "Aenderung-Konto", kind: "account", account_type: "giro", owner_ids: [] });
    await importCsv(assetId, [["01.05.2024", "-10,00", "Rewe", "Einkauf", "REF-100"]]);

    const textOnlyChange = await runImportParsedForAmountCheck(assetId, [
      ["01.05.2024", "-10,00", "Rewe Markt GmbH", "Einkauf", "REF-100"],
    ]);
    expect(textOnlyChange).toHaveLength(0);

    const amountChange = await runImportParsedForAmountCheck(assetId, [
      ["01.05.2024", "-15,00", "Rewe", "Einkauf", "REF-100"],
    ]);
    expect(amountChange).toHaveLength(1);
    expect(amountChange[0].oldAmountCents).toBe(-1000);
    expect(amountChange[0].newAmountCents).toBe(-1500);
  });

  async function runImportParsedForAmountCheck(assetId: number, rows: string[][]) {
    const { parseRows } = await import("@/lib/import/runImport");
    const { parsed } = parseRows({
      assetId,
      filename: "test.csv",
      profileId: null,
      headers: ["Datum", "Betrag", "Empfaenger", "Verwendungszweck", "Referenz"],
      rows,
      roleToIndex: { date: 0, amount: 1, counterparty: 2, purpose: 3, external_id: 4 },
      dateFormat: "dd.MM.yyyy",
      decimalFormat: "de",
      mode: "upsert",
      currentBalanceInput: null,
    });
    return detectAmountChanges(assetId, parsed);
  }
});

// B3: Deterministische Alias-Priorität
describe("Deterministische Alias-Priorität (B3)", () => {
  it("name_exact gewinnt vor name_fuzzy auch wenn beide auf denselben Text treffen", async () => {
    const catExact = await createCategory({ name: "Exact-Kategorie", color: "#111", parent_id: null });
    const catFuzzy = await createCategory({ name: "Fuzzy-Kategorie", color: "#222", parent_id: null });

    const merchantExact = await createMerchant({ canonical_name: "prio-exact-merchant", display_name: "Prio Exact", default_category_id: catExact, is_builtin: 0 });
    const merchantFuzzy = await createMerchant({ canonical_name: "prio-fuzzy-merchant", display_name: "Prio Fuzzy", default_category_id: catFuzzy, is_builtin: 0 });

    // Fuzzy-Alias mit niedrigerem priority-Wert (= hoehere Prioritaet nach altem Denken)
    await addMerchantAlias({ merchant_id: merchantFuzzy, match_type: "name_fuzzy", match_field: "counterparty", match_value: "unique-prio-test-merchant", priority: 5 });
    // Exact-Alias mit hoeherem priority-Wert – soll trotzdem gewinnen, weil match_type praevaliert
    await addMerchantAlias({ merchant_id: merchantExact, match_type: "name_exact", match_field: "counterparty", match_value: "unique-prio-test-merchant", priority: 99 });

    const assetId = await createAsset({ name: "B3-Prio-Konto", kind: "account", account_type: "giro", owner_ids: [] });
    const txId = await insertRawTransaction({ asset_id: assetId, booking_date: "2024-06-01", counterparty: "unique-prio-test-merchant", amount_cents: -500 });

    await runPipelineForTransactions([txId]);
    const tx = await getTransactionRow(txId);

    // name_exact muss gewinnen – Exact-Merchant hat catExact
    expect(tx.merchant_id).toBe(merchantExact);
    expect(tx.category_id).toBe(catExact);
  });

  it("bei gleicher match_type und gleichem priority-Wert entscheidet match_field (counterparty vor purpose)", async () => {
    const catCp = await createCategory({ name: "Counterparty-Kat", color: "#333", parent_id: null });
    const catPurp = await createCategory({ name: "Purpose-Kat", color: "#444", parent_id: null });

    const merchantCp = await createMerchant({ canonical_name: "field-cp-merchant", display_name: "Field CP", default_category_id: catCp, is_builtin: 0 });
    const merchantPurp = await createMerchant({ canonical_name: "field-purp-merchant", display_name: "Field Purp", default_category_id: catPurp, is_builtin: 0 });

    await addMerchantAlias({ merchant_id: merchantPurp, match_type: "name_fuzzy", match_field: "purpose", match_value: "field-test-unique-keyword", priority: 10 });
    await addMerchantAlias({ merchant_id: merchantCp, match_type: "name_fuzzy", match_field: "counterparty", match_value: "field-test-unique-keyword", priority: 10 });

    const assetId = await createAsset({ name: "B3-Field-Konto", kind: "account", account_type: "giro", owner_ids: [] });
    const db = await getDb();
    const fingerprint = "2024-06-02|-600|field-test-unique-keyword";
    const res = await db.execute(
      "insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint) values ($1,$2,$3,$4,$5,'import',$6)",
      [assetId, "2024-06-02", "field-test-unique-keyword", "field-test-unique-keyword", -600, fingerprint],
    );
    const txId = res.lastInsertId as number;
    await runPipelineForTransactions([txId]);
    const tx = await getTransactionRow(txId);

    // counterparty-field-Alias muss vor purpose-field-Alias gewinnen
    expect(tx.merchant_id).toBe(merchantCp);
    expect(tx.category_id).toBe(catCp);
  });
});


describe("Tempo", () => {
  it("kategorisiert 5.000 Buchungen zügig und erkennt Umbuchungen in beide Richtungen", async () => {
    const giro = await createAsset({ name: "Tempo Giro", kind: "account", account_type: "giro", owner_ids: [] });
    const saving = await createAsset({ name: "Tempo Tagesgeld", kind: "account", account_type: "tagesgeld", owner_ids: [] });
    const ids: number[] = [];
    for (let i = 0; i < 2_500; i += 1) {
      const date = `2024-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`;
      ids.push(await insertRawTransaction({ asset_id: giro, booking_date: date, counterparty: `Laden ${i % 400}`, amount_cents: -(1_000_000 + i) }));
      ids.push(await insertRawTransaction({ asset_id: saving, booking_date: date, counterparty: `Eingang ${i % 400}`, amount_cents: 1_000_000 + i }));
    }
    const start = performance.now();
    const result = await runPipelineForTransactions(ids);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(result.transfersFound).toBe(2_500);
  }, 30_000);
});

describe("Umbuchungen und Gespartes (Pipeline-Integration)", () => {
  const giro = () => createAsset({ name: "Alltag", kind: "account", account_type: "giro", owner_ids: [] });
  const status = async (id: number) => {
    const tx = await getTransactionRow(id);
    return [tx.is_transfer, tx.transfer_status, tx.is_saving];
  };

  it("der volle eigene Name ohne Gegenbuchung ist ein Vorschlag, den ein Nein dauerhaft abschaltet", async () => {
    await createPerson({ name: "Petra Beispielfrau" });
    const asset = await giro();
    const book = (date: string) => insertRawTransaction({ asset_id: asset, booking_date: date, counterparty: "Beispielfrau, Petra", amount_cents: -7311 });
    const first = await book("2024-07-01");
    await runPipelineForTransactions([first]);
    expect(await status(first)).toEqual([1, "suggested", 0]);

    await dismissTransferPair(first);
    const second = await book("2024-08-01");
    await runPipelineForTransactions([second]);
    expect(await status(first)).toEqual([0, null, 0]);
    expect(await status(second)).toEqual([0, null, 0]);
  });

  it("nach einem Ja gelten weitere Buchungen mit diesem Empfänger ohne Rückfrage", async () => {
    await createPerson({ name: "Anton Testperson" });
    const asset = await giro();
    const book = (date: string) => insertRawTransaction({ asset_id: asset, booking_date: date, counterparty: "Anton Testperson", amount_cents: -8422 });
    const [first, second] = [await book("2024-07-01"), await book("2024-08-01")];
    await runPipelineForTransactions([first, second]);
    await confirmTransferPair(first);
    expect(await status(second)).toEqual([1, "confirmed", 0]);
    const third = await book("2024-09-01");
    await runPipelineForTransactions([third]);
    expect(await status(third)).toEqual([1, "confirmed", 0]);
  });

  it("verbindet eine einseitige Umbuchung, sobald die Gegenbuchung später importiert wird", async () => {
    const asset = await giro();
    const other = await createAsset({ name: "Zweitkonto", kind: "account", account_type: "giro", iban: "DE55 0000 0000 0000 0000 07", owner_ids: [] });
    const out = await insertRawTransaction({ asset_id: asset, booking_date: "2024-07-05", counterparty: "Irgendwer", amount_cents: -9533, extra_fields_json: JSON.stringify({ recipient_iban: "DE55000000000000000007" }) });
    await runPipelineForTransactions([out]);
    const into = await insertRawTransaction({ asset_id: other, booking_date: "2024-07-08", counterparty: "Irgendwer", amount_cents: 9533 });
    await runPipelineForTransactions([into]);
    expect((await getTransactionRow(into)).transfer_pair_id).toBe(out);
    expect(await status(into)).toEqual([1, "confirmed", 0]);
  });

  it("Geldanlage ist gespart, auf dem Sparkonto dagegen nur ein Tausch", async () => {
    const [asset, saving] = [await giro(), await createAsset({ name: "Cash", kind: "account", account_type: "tagesgeld", owner_ids: [] })];
    const buy = (asset_id: number, cents: number) => insertRawTransaction({ asset_id, booking_date: "2024-07-20", counterparty: "Trade Republic", purpose: "Sparplan", amount_cents: cents });
    const [fromGiro, fromSaving] = [await buy(asset, -10101), await buy(saving, -20202)];
    await runPipelineForTransactions([fromGiro, fromSaving]);
    expect(await status(fromGiro)).toEqual([0, null, 1]);
    expect(await status(fromSaving)).toEqual([1, "confirmed", 0]);
  });

  it("prüft ältere Buchungen nach, ohne von Hand Eingeordnetes anzufassen", async () => {
    const asset = await giro();
    const book = () => insertRawTransaction({ asset_id: asset, booking_date: "2024-07-21", counterparty: "Scalable Capital", amount_cents: -30303 });
    const [old, manual] = [await book(), await book()];
    await (await getDb()).execute("update transactions set categorization_source = 'manual' where id = $1", [manual]);
    await rescanTransfersAndSavings();
    expect(await status(old)).toEqual([0, null, 1]);
    expect(await status(manual)).toEqual([0, null, 0]);
  });

  it("„Künftig immer“ legt eine Regel an und zieht vorhandene Buchungen nach", async () => {
    const asset = await giro();
    const book = () => insertRawTransaction({ asset_id: asset, booking_date: "2024-07-22", counterparty: "Notgroschen bei Oma", amount_cents: -4444 });
    const [first, second] = [await book(), await book()];
    expect(await alwaysTreatAs((await getTransaction(first))!, "saving", null, "Test")).toBe(1);
    const third = await book();
    await runPipelineForTransactions([third]);
    expect(await status(second)).toEqual([0, null, 1]);
    expect(await status(third)).toEqual([0, null, 1]);
  });
});

describe("Verrechnungskonto und Depot (Pipeline-Integration)", () => {
  const account = (name: string, over: Partial<Parameters<typeof createAsset>[0]> = {}) => createAsset({ name, kind: "account", account_type: "giro", owner_ids: [], ...over });
  const book = async (asset_id: number, date: string, counterparty: string, amount_cents: number, depotKind: string | null = null, extra: object | null = null) => {
    const id = await insertRawTransaction({ asset_id, booking_date: date, counterparty, amount_cents, extra_fields_json: extra ? JSON.stringify(extra) : null });
    if (depotKind) await (await getDb()).execute("update transactions set depot_kind = $1 where id = $2", [depotKind, id]);
    return id;
  };
  const state = async (id: number) => {
    const tx = await getTransactionRow(id);
    return { transfer: tx.is_transfer, saving: tx.is_saving, excluded: tx.exclude_from_stats, pair: tx.transfer_pair_id };
  };
  const categoryKey = async (id: number) =>
    (await (await getDb()).select<{ key: string }[]>("select c.template_key as key from transactions t join categories c on c.id = t.category_id where t.id = $1", [id]))[0]?.key;

  it("Einzahlung beim Broker ist gespart, der Kauf danach nur ein Tausch", async () => {
    const [giro, cash] = [await account("Depotgiro"), await account("Scalable Verrechnung", { is_settlement: true })];
    const out = await book(giro, "2025-01-06", "Baader Bank AG", -61_001);
    const into = await book(cash, "2025-01-07", "Scalable Einzahlung", 61_001, "deposit");
    const buy = await book(cash, "2025-01-08", "Welt-ETF", -60_002, "buy");
    const dividend = await book(cash, "2025-01-09", "Welt-ETF", 311, "dividend");
    const fee = await book(cash, "2025-01-10", "Scalable Gebühr", -99, "fee");
    await runPipelineForTransactions([out, into, buy, dividend, fee]);
    expect(await state(out)).toEqual({ transfer: 1, saving: 1, excluded: 0, pair: into });
    expect(await state(into)).toEqual({ transfer: 1, saving: 0, excluded: 0, pair: out });
    expect(await state(buy)).toEqual({ transfer: 1, saving: 0, excluded: 1, pair: null });
    expect(await state(dividend)).toEqual({ transfer: 0, saving: 0, excluded: 0, pair: null });
    expect(await Promise.all([buy, dividend, fee].map(categoryKey))).toEqual(["sparen_anlegen.wertpapieranlage", "einnahmen.kapitaleinkommen", "bank_kredit.bankgebuehren"]);
  });

  it("eine sofort wieder angelegte Dividende ist Einnahme und gespart", async () => {
    const cash = await account("TR Wiederanlage", { is_settlement: true });
    const dividend = await book(cash, "2025-05-06", "Beispiel AG", 721, "dividend");
    const again = await book(cash, "2025-05-06", "Beispiel AG", -721, "buy");
    const other = await book(cash, "2025-05-06", "Beispiel AG", -5_000, "buy");
    await runPipelineForTransactions([again, dividend, other]);
    expect(await state(dividend)).toEqual({ transfer: 0, saving: 0, excluded: 0, pair: null });
    expect(await state(again)).toEqual({ transfer: 0, saving: 1, excluded: 0, pair: null });
    expect(await state(other)).toEqual({ transfer: 1, saving: 0, excluded: 1, pair: null });
    const kpis = await getDashboardKpis({ assetId: cash, personId: null, from: "2025-05-01", to: "2025-05-31" }, "month", "prev_period");
    expect(kpis).toMatchObject({ incomeCents: 721, expensesCents: 0, savingCents: 721 });
    // Ein zweiter Durchlauf ändert nichts.
    await rescanTransfersAndSavings();
    expect(await state(again)).toEqual({ transfer: 0, saving: 1, excluded: 0, pair: null });
  });

  it("Zinsen und Dividenden sind Kapitaleinkommen, auch wenn ein Händler so heißt", async () => {
    const [giro, cash] = [await account("Zinsgiro"), await account("Dividendenkonto", { is_settlement: true })];
    const interest = await book(giro, "2025-06-30", "Beispielbank", 412);
    const shop = await book(cash, "2025-06-12", "Netflix", 512, "dividend");
    const db = await getDb();
    await db.execute("update transactions set purpose = 'Habenzinsen 2. Quartal' where id = $1", [interest]);
    await db.execute("update transactions set categorization_source = 'merchant', category_id = (select id from categories where template_key = 'shopping_unterhaltung') where id = $1", [shop]);
    await runPipelineForTransactions([interest, shop]);
    expect(await Promise.all([interest, shop].map(categoryKey))).toEqual(["einnahmen.kapitaleinkommen", "einnahmen.kapitaleinkommen"]);
  });

  it("ein Kauf direkt vom Alltagskonto ist gespart", async () => {
    const buy = await book(await account("Alltag mit Depot"), "2025-01-08", "Welt-ETF", -7_003, "buy");
    await runPipelineForTransactions([buy]);
    expect(await state(buy)).toEqual({ transfer: 0, saving: 1, excluded: 0, pair: null });
  });

  it("lernt die IBAN eines eigenen Kontos aus zwei bestätigten Umbuchungen", async () => {
    const [giro, saving] = [await account("Lerngiro"), await account("Lernsparen", { account_type: "tagesgeld" })];
    const iban = { recipient_iban: "DE89370400440532013000" };
    const ids: number[] = [];
    for (const date of ["2025-02-03", "2025-03-03"]) ids.push(await book(giro, date, "Umbuchung", -12_345, null, iban), await book(saving, date, "Umbuchung", 12_345));
    await runPipelineForTransactions(ids);
    const db = await getDb();
    expect(await learnIbans(db)).toBe(1);
    expect(await learnIbans(db)).toBe(0);
    expect(await db.select("select iban from assets where id = $1", [saving])).toEqual([{ iban: "DE89370400440532013000" }]);
  });

  it("ein neuer Alias macht aus einem erkannten Vertrag nachträglich eine Umbuchung", async () => {
    const person = await createPerson({ name: "Carla Musterdame" });
    const giro = await account("Aliasgiro");
    const ids: number[] = [];
    for (const month of ["01", "02", "03"]) ids.push(await book(giro, `2025-${month}-15`, "Carla Geburtsname", -25_252));
    await runPipelineForTransactions(ids);
    await detectRecurringPatterns(giro);
    expect((await getTransactionRow(ids[0])).contract_id).not.toBeNull();

    await addPersonAlias(person, "Carla Geburtsname");
    const result = await rescanTransfersAndSavings();
    expect(result.contractsRemoved).toBeGreaterThanOrEqual(1);
    expect(result.transfersFound).toBeGreaterThanOrEqual(3);
    expect(await getTransactionRow(ids[0])).toMatchObject({ contract_id: null, is_transfer: 1 });
  });

  it("Depotbuchungen werden weder Vertrag noch wiederkehrende Zahlung", async () => {
    const cash = await account("TR Verrechnung", { is_settlement: true });
    const ids: number[] = [];
    for (const month of ["01", "02", "03", "04"]) ids.push(await book(cash, `2025-${month}-02`, "Sparplan-ETF", -5_055, "buy"));
    await runPipelineForTransactions(ids);
    await detectRecurringPatterns(cash);
    expect(await getTransactionRow(ids[0])).toMatchObject({ contract_id: null, recurring_payment_id: null });
  });
});
