/**
 * Was als Einnahme, Ausgabe oder Gespartes zählt. Übersicht, Budgets und Buchungsliste müssen dasselbe meinen.
 *
 * Eine Erstattung mindert die Ausgabe ihrer Kategorie, statt als Einnahme zu gelten. Beim Sparen zählt der
 * Saldo: Wer 500 € anlegt und 200 € zurückholt, hat 300 € gespart.
 */
export type Flow = "income" | "expense" | "saving";

/** Kontoarten, auf denen Geld als gespart gilt, dazu kommen Verrechnungskonten von Depots */
export const SAVING_ACCOUNT_TYPES = ["tagesgeld", "depot"];
const ON_SAVING_ACCOUNT = `t.asset_id in (select id from assets where account_type in (${SAVING_ACCOUNT_TYPES.map((type) => `'${type}'`).join(", ")}) or is_settlement = 1)`;

/** Richtung der Hauptkategorie, ohne Kategorie entscheidet das Vorzeichen */
const DIRECTION = `coalesce(
  (select coalesce(p.direction, c.direction) from categories c left join categories p on p.id = c.parent_id where c.id = t.category_id),
  case when t.amount_cents < 0 then 'ausgabe' else 'einnahme' end)`;
const EVERYDAY = "t.is_transfer = 0 and t.is_saving = 0 and t.exclude_from_stats = 0";

export const FLOW_SQL: Record<Flow, string> = {
  income: `${EVERYDAY} and ${DIRECTION} = 'einnahme'`,
  expense: `${EVERYDAY} and ${DIRECTION} = 'ausgabe'`,
  // Von einem Paar zählt nur die Seite, die nicht auf dem Sparkonto liegt.
  saving: `t.is_saving = 1 and t.exclude_from_stats = 0 and not (t.transfer_pair_id is not null and ${ON_SAVING_ACCOUNT})`,
};

/** Beitrag einer Buchung zu ihrem Geldstrom. Ausgaben und Gespartes stehen darin positiv. */
export const FLOW_CENTS: Record<Flow, string> = {
  income: "t.amount_cents",
  expense: "-t.amount_cents",
  // Vom Verrechnungskonto aus gekauft zählt nur eine wieder angelegte Dividende, siehe markReinvestments.
  saving: `case when ${ON_SAVING_ACCOUNT} and coalesce(t.depot_kind, '') not in ('buy', 'sell') then t.amount_cents else -t.amount_cents end`,
};

export const flowSum = (flow: Flow) => `coalesce(sum(case when ${FLOW_SQL[flow]} then ${FLOW_CENTS[flow]} else 0 end), 0)`;
