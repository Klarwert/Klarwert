import { beforeAll, describe, it, expect } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { runMigrations } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { createPerson } from "@/db/repositories/persons";
import { addPersonAlias } from "@/db/repositories/personAliases";
import { listNotifications } from "@/db/repositories/notifications";
import { rescanTransfersAndSavings, runPipelineForTransactions } from "@/lib/pipeline";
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

  it("Stufe 3 Alias-Namenstreffer erzeugt nur einen Hinweis, markiert aber nichts automatisch (case-insensitiv)", async () => {
    const girokontoId = await createAsset({ name: "Giro 2", kind: "account", account_type: "giro", owner_ids: [] });
    const personId = await createPerson({ name: "Max Mustermann" });
    await addPersonAlias(personId, "M. Mustermann");

    // Bewusst andere Groß-/Kleinschreibung als der hinterlegte Alias – Erkennung muss trotzdem greifen.
    const txId = await insertRawTransaction({
      asset_id: girokontoId,
      booking_date: "2024-05-02",
      counterparty: "m. mustermann",
      amount_cents: -20000,
    });

    await runPipelineForTransactions([txId]);

    const tx = await getTransactionRow(txId);
    expect(tx.is_transfer).toBe(0);
    expect(tx.transfer_status).toBeNull();

    const notifications = await listNotifications();
    const hint = notifications.find((n) => n.ref_table === "transfer_name_hint" && n.ref_id === personId);
    expect(hint).toBeTruthy();
    expect(hint!.message).toContain("Max Mustermann");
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
