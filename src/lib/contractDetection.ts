import { getDb, runInTransaction } from "@/db/client";
import Database from "@tauri-apps/plugin-sql";
import type { ContractInterval } from "@/db/types";
import { loadOpenContracts, matchContract, type OpenContract } from "@/lib/contractMatching";
import { amountFits, amountsConsistent, amountVaries, contractAmount, FIXED_TOLERANCE, intervalOf, isVarying, regularSeries, senderKey, senderOf, similarPurpose, tokenOverlap, usualAmount, VARYING_TOLERANCE } from "@/lib/contractPatterns";
import { isPaymentProvider, realCounterparty } from "@/lib/merchant-match";
import { payeeName } from "@/lib/payeeName";
import { isSalary } from "@/lib/pipeline/keywords";
import { suggestCategory } from "@/lib/pipeline/suggest-category";
import { normalizeString as normalize } from "@/lib/stringNormalization";

interface Candidate {
  id: number;
  booking_date: string;
  amount_cents: number;
  counterparty: string;
  purpose: string | null;
  real_payee: string | null;
  category_id: number | null;
  asset_id: number;
}

/** Steht nur „PayPal“ da, kann es jeder Laden sein. */
const isAnyShop = (tx: Candidate) => isPaymentProvider(realCounterparty(tx));

/** Umbuchungen, Depotbuchungen und Geld fürs Depot: eigenes Geld, das nur den Platz wechselt */
const OWN_MONEY = `is_transfer = 1 or depot_kind is not null or (is_saving = 1 and category_id in (
  select id from categories where template_key in ('sparen_anlegen.wertpapieranlage', 'sparen_anlegen.festgeld_tagesgeld_sparkonto')))`;

/** Wer hier zweimal gleich viel ausgibt oder abhebt, hat noch keinen Vertrag. */
const EVERYDAY_SHOPPING = `(select id from categories where template_key in ('lebenshaltung.lebensmittel_getraenke', 'lebenshaltung.drogerie',
  'lebenshaltung.haushaltsbedarf', 'freizeit_hobbies_soziales.restaurant_cafe_bar', 'mobilitaet.tanken', 'wohnen.heimwerken_garten',
  'gesundheit_wellness.arznei_heilmittel', 'bank_kredit.barauszahlung', 'einnahmen.bareinzahlung'))`;

/** Zweimal derselbe Betrag ohne festen Abstand ist meist Zufall. */
const MIN_IRREGULAR = 3;

/** Entfernt von selbst erkannte Verträge, die in Wahrheit eigenes Geld oder Einkäufe sind. Bestätigte bleiben. */
export async function removeWrongContracts(db: Database): Promise<number> {
  const linked = (table: string, column: string) => `exists (select 1 from transactions where ${column} = ${table}.id and is_deleted = 0)
    and not exists (select 1 from transactions where ${column} = ${table}.id and is_deleted = 0 and not (${OWN_MONEY}))`;
  const contracts = await db.select<{ id: number }[]>(
    `select id from contracts where is_deleted = 0 and coalesce(detection_method, 'auto') = 'auto' and status not in ('confirmed', 'paused')
       and id not in (select source_contract_id from rules where source_contract_id is not null and is_deleted = 0)
       and (coalesce(category_id, 0) in ${EVERYDAY_SHOPPING} or ${linked("contracts", "contract_id")})`,
  );
  for (const { id } of contracts) {
    await db.execute("update contracts set is_deleted = 1 where id = $1", [id]);
    await db.execute(
      "update transactions set contract_id = null, categorization_source = case when categorization_source = 'contract' then 'none' else categorization_source end where contract_id = $1",
      [id],
    );
  }
  const payments = await db.select<{ id: number }[]>(
    `select id from recurring_payments where is_deleted = 0 and is_dismissed = 0 and (coalesce(category_id, 0) in ${EVERYDAY_SHOPPING} or (${linked("recurring_payments", "recurring_payment_id")})
       or (select count(*) from transactions where recurring_payment_id = recurring_payments.id and is_deleted = 0) < ${MIN_IRREGULAR})`,
  );
  for (const { id } of payments) {
    await db.execute("update recurring_payments set is_deleted = 1 where id = $1", [id]);
    await db.execute("update transactions set recurring_payment_id = null where recurring_payment_id = $1", [id]);
  }
  return contracts.length + payments.length;
}

/** Hier gehört ein schwankender Betrag dazu: Gehalt mit Zuschlägen, Strom nach Verbrauch. */
const VARYING_CATEGORIES = `select id from categories where template_key in ('einnahmen.gehalt', 'einnahmen.rente_pension', 'einnahmen.staatliche_leistung_foerderung',
  'einnahmen.unterhalt', 'einnahmen.mieteinnahmen', 'wohnen.strom', 'wohnen.gas', 'wohnen.wohnnebenkosten', 'wohnen.miete_wohngeld', 'wohnen.immobilienkredit',
  'lebenshaltung.handy', 'lebenshaltung.festnetz_internet', 'mobilitaet.kfz_versicherung', 'mobilitaet.kfz_kredit_leasing_kauf', 'bank_kredit.kredittilgung_zinsen', 'versicherung')
  or parent_id in (select id from categories where template_key = 'versicherung')`;

/** So viel Geld jeden Monat vom selben Absender ist ein festes Einkommen, auch ohne das Wort „Gehalt“. */
const REGULAR_INCOME_CENTS = 50_000;
const EMPLOYER = /\b(gmbh|mbh|ag|kg|kgaa|ug|ohg|se|e\.? ?v|e\.? ?k|inc|ltd|stiftung|landesamt|bundeskasse|landeskasse|stadt|gemeinde|landkreis|klinikum|universitaet|universität|kanzlei|praxis)\b/i;

/** Ein neuer Preis liegt nah am alten. Mehr ist eher ein anderer Kauf. */
const MAX_PRICE_CHANGE = 0.35;

const DAY_MS = 86_400_000;
const PATIENCE_DAYS: Record<ContractInterval, number> = { monthly: 75, quarterly: 135, yearly: 456, irregular: 75 };

/** Kauft man bei diesem Absender auch sonst ein, ist ein anderer Betrag eher ein Einkauf als ein neuer Preis. */
async function hasOtherPurchases(tx: Candidate, db: Database): Promise<boolean> {
  const others = await db.select<{ amount_cents: number }[]>(
    `select amount_cents from transactions where is_deleted = 0 and contract_id is null and id != $1 and asset_id = $2 and counterparty = $3
       and (amount_cents > 0) = ($4 > 0) and booking_date > date($5, '-6 months')`,
    [tx.id, tx.asset_id, tx.counterparty, tx.amount_cents, tx.booking_date],
  );
  return others.some((o) => !amountsConsistent([o.amount_cents, tx.amount_cents]));
}

/** Neue Zahlungen kommen zu ihrem Vertrag, auch wenn ihn noch niemand bestätigt hat. Gibt zurück, was übrig bleibt. */
async function attachToContracts(candidates: Candidate[], contracts: OpenContract[], db: Database): Promise<Candidate[]> {
  const attach = (tx: Candidate, contract: OpenContract) =>
    db.execute("update transactions set contract_id = $1, category_id = coalesce(category_id, $2) where id = $3", [contract.id, contract.category_id, tx.id]);
  const open: Candidate[] = [];
  for (const tx of candidates) {
    const contract = matchContract(contracts, tx);
    if (contract) await attach(tx, contract);
    else open.push(tx);
  }

  // Neuer Preis: Der Absender bucht nur diesen einen Vertrag ab, und die Zahlung kommt im gewohnten Abstand mit gewohntem Zweck.
  const left: Candidate[] = [];
  for (const tx of open) {
    const sender = senderOf(tx);
    const own = contracts.filter((c) => c.senders.has(sender));
    const [contract] = own;
    const near = own.length === 1 && !isAnyShop(tx) && Math.sign(tx.amount_cents) === Math.sign(contract.current_amount_cents) && Math.abs(tx.amount_cents / contract.current_amount_cents - 1) <= MAX_PRICE_CHANGE;
    if (near && open.filter((o) => senderOf(o) === sender && o.booking_date.slice(0, 7) === tx.booking_date.slice(0, 7)).length === 1) {
      const [last] = await db.select<{ booking_date: string; purpose: string | null }[]>(
        "select booking_date, purpose from transactions where contract_id = $1 and is_deleted = 0 order by booking_date desc, id desc limit 1",
        [contract.id],
      );
      const isNext = last && last.booking_date < tx.booking_date && contract.interval !== "irregular" && intervalOf([last.booking_date, tx.booking_date]) === contract.interval;
      if (isNext && similarPurpose(last.purpose, tx.purpose) && !(await hasOtherPurchases(tx, db))) {
        await attach(tx, contract);
        continue;
      }
    }
    left.push(tx);
  }
  return left;
}

/**
 * Preisänderung und Ende der Verträge dieses Kontos. Schwankt der Betrag, folgt der Vertrag still dem üblichen.
 * Neue Buchungen auf einem anderen Konto sagen nichts darüber, ob ein Vertrag noch läuft.
 */
async function updateContracts(contracts: OpenContract[], assetId: number, referenceTime: number, db: Database): Promise<void> {
  for (const contract of contracts) {
    if (contract.status === "paused") continue;
    const recent = await db.select<{ booking_date: string; amount_cents: number; asset_id: number }[]>(
      "select booking_date, amount_cents, asset_id from transactions where contract_id = $1 and is_deleted = 0 order by booking_date desc limit 6",
      [contract.id],
    );
    const latest = recent[0];
    if (!latest || latest.asset_id !== assetId) continue;

    let { status } = contract;
    if (isVarying(contract)) {
      const usual = usualAmount(recent);
      if (usual !== contract.current_amount_cents) await db.execute("update contracts set current_amount_cents = $1 where id = $2", [usual, contract.id]);
    } else if (status !== "price_changed" && !amountFits(latest.amount_cents, contract)) {
      status = "price_changed";
      await db.execute("update contracts set status = $1, previous_amount_cents = $2, current_amount_cents = $3 where id = $4", [
        status,
        contract.current_amount_cents,
        latest.amount_cents,
        contract.id,
      ]);
    }

    const overdue = (referenceTime - Date.parse(latest.booking_date)) / DAY_MS > PATIENCE_DAYS[contract.interval];
    if (overdue && status !== "suggested_ended") await db.execute("update contracts set status = 'suggested_ended' where id = $1", [contract.id]);
    // Es kommt wieder Geld: Der Vertrag läuft doch noch.
    if (!overdue && status === "suggested_ended") {
      await db.execute(
        `update contracts set status = case when is_manual = 1 or exists (select 1 from rules where source_contract_id = contracts.id and is_deleted = 0) then 'confirmed' else 'detected' end
         where id = $1`,
        [contract.id],
      );
    }
  }
}

interface NewContract {
  group: Candidate[];
  interval: ContractInterval;
  categoryId: number | null;
}

async function createContract({ group, interval, categoryId }: NewContract, db: Database): Promise<void> {
  const latest = group.reduce((a, b) => (b.booking_date > a.booking_date ? b : a));
  const { cents, varies } = contractAmount(group);
  const result = await db.execute(
    `insert into contracts (name, current_amount_cents, amount_tolerance_percent, interval, status, detection_method, category_id)
     values ($1, $2, $3, $4, 'detected', 'auto', $5)`,
    [payeeName(realCounterparty(latest)), cents, varies ? VARYING_TOLERANCE : FIXED_TOLERANCE, interval, categoryId],
  );
  await link("contract_id", result.lastInsertId as number, group, db);
}

const link = (column: "contract_id" | "recurring_payment_id", id: number, group: Candidate[], db: Database) =>
  db.execute(`update transactions set ${column} = $1 where id in (${group.map((_, i) => `$${i + 2}`).join(", ")})`, [id, ...group.map((g) => g.id)]);

const categoryOf = async (group: Candidate[], db: Database): Promise<number | null> =>
  group.find((g) => g.category_id !== null)?.category_id ?? (await suggestCategory(group.reduce((a, b) => (b.booking_date > a.booking_date ? b : a)), db));

/** Gehalt, Rente, Strom: fester Rhythmus vom selben Absender, aber mal mehr, mal weniger. Gibt zurück, was übrig bleibt. */
async function detectVaryingContracts(groups: Map<string, Candidate[]>, db: Database): Promise<Set<number>> {
  const varying = new Set((await db.select<{ id: number }[]>(VARYING_CATEGORIES)).map((c) => c.id));
  const salary = (await db.select<{ id: number }[]>("select id from categories where template_key = 'einnahmen.gehalt' and is_deleted = 0"))[0]?.id ?? null;
  const used = new Set<number>();
  for (const all of groups.values()) {
    // Jeden Monat irgendein Einkauf über PayPal ist kein Vertrag.
    if (isAnyShop(all[0])) continue;
    for (const bookings of [all.filter((b) => b.amount_cents > 0), all.filter((b) => b.amount_cents < 0)]) {
      const regular = regularSeries(bookings);
      if (!regular) continue;
      const { series, interval } = regular;
      const [{ counterparty }] = series;
      const named = series.some((b) => isSalary(b) || (b.category_id !== null && b.category_id === salary));
      const income = usualAmount(series) >= REGULAR_INCOME_CENTS;
      const expected = income || series.filter((b) => b.category_id !== null && varying.has(b.category_id)).length > series.length / 2;
      if (!named && !(expected && series.length >= MIN_IRREGULAR)) continue;

      let categoryId = named ? (series.find((b) => b.category_id !== null)?.category_id ?? salary) : await categoryOf(series, db);
      if (categoryId === null && income && interval === "monthly" && EMPLOYER.test(counterparty)) categoryId = salary;
      await createContract({ group: series, interval, categoryId }, db);
      if (categoryId !== null && categoryId === salary) {
        for (const b of series) if (b.category_id === null) await db.execute("update transactions set category_id = $1 where id = $2", [salary, b.id]);
      }
      for (const b of series) used.add(b.id);
    }
  }
  return used;
}

/**
 * Ordnet Buchungen eines Kontos bestehenden Verträgen zu und erkennt neue Verträge und wiederkehrende
 * Zahlungen. Prüft dabei bestehende Verträge auf Preisänderung und Ende (Product Spec 4.4).
 *
 * @param assetId   Konto-ID.
 * @param dbOrNull  Optionale offene DB-Connection (aus Import-Transaktion).
 *                  Wenn übergeben, wird diese verwendet – kein eigenes BEGIN/COMMIT!
 */
export async function detectRecurringPatterns(assetId: number, dbOrNull?: Database): Promise<void> {
  const db = dbOrNull ?? (await getDb());

  // Gemessen wird an der letzten Buchung des Kontos, nicht an heute: Ein alter Import ist kein beendeter Vertrag.
  const maxDateResult = await db.select<{ max_date: string | null }[]>(
    "select max(booking_date) as max_date from transactions where asset_id = $1 and is_deleted = 0",
    [assetId]
  );
  const maxBookingDate = maxDateResult[0]?.max_date;
  if (!maxBookingDate) return;

  // Auch von Hand eingeordnete Buchungen: Der Vertrag ändert ihre Kategorie nicht.
  const found = await db.select<Candidate[]>(
    `select id, asset_id, booking_date, amount_cents, counterparty, purpose, real_payee, category_id from transactions
     where asset_id = $1 and is_deleted = 0
       and contract_id is null and recurring_payment_id is null and amount_cents != 0
       and coalesce(category_id, 0) not in ${EVERYDAY_SHOPPING} and not (${OWN_MONEY})
     order by booking_date, id`,
    [assetId],
  );
  const contracts = await loadOpenContracts(db);
  const open = await attachToContracts(found, contracts, db);
  await updateContracts(contracts, assetId, new Date(maxBookingDate).getTime(), db);

  // Einmal ausgeblendet oder gelöscht heißt: Diesen Vertrag nicht noch einmal vorschlagen.
  interface Rejected {
    name: string;
    sender: string | null;
    current_amount_cents: number;
    amount_tolerance_percent: number;
    is_dismissed: 0 | 1;
  }
  const rejected = new Map<string, Rejected[]>();
  for (const r of await db.select<Rejected[]>(
    `select name, sender, current_amount_cents, amount_tolerance_percent, is_dismissed from contracts where is_dismissed = 1 or is_deleted = 1
     union all select name, null, typical_amount_cents, 5, 1 from recurring_payments where is_dismissed = 1`,
  )) {
    const key = r.sender ?? senderKey(r.name);
    rejected.set(key, [...(rejected.get(key) ?? []), r]);
  }

  const bySender = new Map<string, Candidate[]>();
  for (const c of open) {
    const sender = senderOf(c);
    if (rejected.get(sender)?.some((r) => r.is_dismissed === 1 || amountFits(c.amount_cents, r))) continue;
    const key = isAnyShop(c) ? `${sender}|${c.amount_cents}` : sender;
    bySender.set(key, [...(bySender.get(key) ?? []), c]);
  }
  const used = await detectVaryingContracts(bySender, db);

  // Alles andere: gleicher Empfänger, ähnlicher Zweck, gleicher Betrag. Ein Zweck wie „Abschlag Januar“,
  // „Abschlag Februar“ ändert sich monatlich, deshalb genügen 70 % gleiche Wörter.
  const groups: Candidate[][] = [];
  for (const bookings of bySender.values()) {
    const byPurpose: Candidate[][] = [];
    for (const candidate of bookings) {
      if (used.has(candidate.id)) continue;
      const purpose = normalize(candidate.purpose ?? candidate.counterparty);
      const same = byPurpose.find(([first]) => tokenOverlap(purpose, normalize(first.purpose ?? first.counterparty)) >= 0.7);
      if (same) same.push(candidate);
      else byPurpose.push([candidate]);
    }
    groups.push(...byPurpose);
  }

  for (const group of groups) {
    if (group.length < 2) continue;
    const amounts = group.map((g) => g.amount_cents);
    const interval = intervalOf(group.map((g) => g.booking_date));
    // Ein Abo, das zwischendurch teurer wurde, ist trotzdem eins.
    const newPrice = interval !== "irregular" && group.length > MIN_IRREGULAR && !amountVaries(group);
    if (!amountsConsistent(amounts) && !newPrice) continue;

    // Zwei fast gleiche Beträge im Abstand eines Monats sind oft Zufall, zwei genau gleiche selten.
    if (group.length === 2 && interval === "monthly" && amounts[0] !== amounts[1]) continue;

    if (interval !== "irregular") {
      await createContract({ group, interval, categoryId: await categoryOf(group, db) }, db);
    } else if (group.length >= MIN_IRREGULAR) {
      const result = await db.execute("insert into recurring_payments (name, typical_amount_cents, category_id) values ($1, $2, $3)", [
        payeeName(realCounterparty(group[group.length - 1])),
        Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length),
        await categoryOf(group, db),
      ]);
      await link("recurring_payment_id", result.lastInsertId as number, group, db);
    }
  }
}

/** Nach einer besseren Erkennung: alle Konten noch einmal durchsehen. */
export async function detectContractsInAllAccounts(): Promise<void> {
  await runInTransaction(async (db) => {
    for (const { id } of await db.select<{ id: number }[]>("select id from assets where is_deleted = 0 and kind = 'account' order by id")) await detectRecurringPatterns(id, db);
  });
}

export interface OwnMoneyPattern {
  counterparty: string;
  amountCents: number;
  interval: ContractInterval;
  lastDate: string;
}

/** Sparpläne und Daueraufträge auf eigene Konten. Keine Verträge, aber manchmal will man sie sehen. */
export async function listOwnMoneyPatterns(today: string, db: Database): Promise<OwnMoneyPattern[]> {
  const rows = await db.select<{ counterparty: string; amount_cents: number; booking_date: string }[]>(
    `select counterparty, amount_cents, booking_date from transactions
     where is_deleted = 0 and amount_cents < 0 and (${OWN_MONEY}) and booking_date >= date($1, '-15 months') order by booking_date desc`,
    [today],
  );
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${normalize(payeeName(row.counterparty))}|${row.amount_cents}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .filter((group) => group.length >= MIN_IRREGULAR && Date.parse(today) - Date.parse(group[0].booking_date) < 100 * 86_400_000)
    .map((group) => ({ counterparty: group[0].counterparty, amountCents: group[0].amount_cents, interval: intervalOf(group.map((g) => g.booking_date)), lastDate: group[0].booking_date }))
    .filter((pattern) => pattern.interval !== "irregular")
    .sort((a, b) => a.amountCents - b.amountCents);
}
