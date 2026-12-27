export type AssetKind = "account" | "valuable";
/** Was eine Buchung auf dem Verrechnungskonto mit dem Depot zu tun hat */
export type DepotKind = "buy" | "sell" | "dividend" | "interest" | "fee" | "tax" | "deposit" | "withdrawal";
export type AccountType = "giro" | "tagesgeld" | "kreditkarte" | "depot" | "darlehen";
export type ValuableType = "bausparvertrag" | "bargeld" | "sonstiges";
export type ValueHistorySource = "manual" | "anchor";
export type PersonRole = "adult" | "child";

export interface Person {
  id: number;
  name: string;
  role: PersonRole;
  birth_year: number | null;
  is_active: 0 | 1;
  created_at: string;
  kirchensteuer_aktiv: 0 | 1;
  bundesland: string | null;
}

export interface Sparzweck {
  id: number;
  name: string;
  color: string;
  target_cents: number | null;
  sort_order: number;
  is_deleted: 0 | 1;
}
export type TransactionSource = "import" | "manual";
export type CategorizationSource = "none" | "manual" | "rule" | "contract" | "merchant" | "similarity";
export type TransferStatus = "suggested" | "confirmed" | null;
export type ImportMode = "upsert" | "replace_all";
export type ImportStatus = "success" | "failed";

export type MerchantAliasMatchType = "account_identifier" | "iban" | "name_exact" | "name_fuzzy" | "regex";
export type CategorizationMatchedBy =
  | "manual"
  | "user_rule"
  | "contract"
  | "transfer"
  | "merchant_iban"
  | "merchant_alias"
  | "similarity"
  | "none";

export interface Merchant {
  id: number;
  canonical_name: string;
  display_name: string;
  default_category_id: number | null;
  source_version: string | null;
  is_builtin: 0 | 1;
  is_active: 0 | 1;
  is_modified: 0 | 1;
  /** @deprecated Nie wirklich genutzt; bleibt im Schema für Kompatibilität erhalten. */
  country?: string;
  /**
   * Herkunft des Eintrags (Migration 031): 'system' (seedDefaultMerchants), 'community'
   * (applyMerchantDataRelease) oder 'user' (manuell angelegt/verändert). Rein informativ/auditierbar -
   * die tatsächliche Konfliktlogik (Community darf lokale Änderungen nie überschreiben) läuft
   * weiterhin über `is_modified`, nicht über dieses Feld.
   */
  source: "system" | "community" | "user";
}

export interface MerchantAlias {
  id: number;
  merchant_id: number;
  match_type: MerchantAliasMatchType;
  match_field: "counterparty" | "purpose" | "any";
  match_value: string;
  priority: number;
}

export interface MerchantSuppression {
  id: number;
  merchant_id: number;
  suppressed_at: string;
}

export interface CategorizationLog {
  id: number;
  transaction_id: number;
  matched_by: CategorizationMatchedBy;
  rule_id: number | null;
  merchant_id: number | null;
  confidence: number;
  applied_at: string;
  alternatives_json: string | null;
}

/** Ein knapp unterlegener Kandidat, der bei der Kategorisierung nicht gewonnen hat (Debug-Anzeige im Drawer). */
export interface CategorizationAlternative {
  matched_by: CategorizationMatchedBy;
  merchant_id?: number | null;
  category_id?: number | null;
  confidence: number;
}

export interface ImportProfile {
  id: number;
  name: string;
  is_builtin: 0 | 1;
  header_fingerprint: string | null;
  delimiter: "," | ";" | "\t" | null;
  encoding: string | null;
  date_format: string | null;
  decimal_format: "de" | "en" | null;
  column_map_json: string;
  source_version?: string | null;
  import_all_columns: 0 | 1;
  account_column_index: number | null;
  locally_modified: 0 | 1;
  country: string;
  is_deleted: 0 | 1;
}

export interface ImportProfileAccountMap {
  id: number;
  import_profile_id: number;
  source_value: string;
  asset_id: number;
}

export interface Asset {
  id: number;
  name: string;
  kind: AssetKind;
  account_type: AccountType | null;
  valuable_type: ValuableType | null;
  default_sparzweck_id: number | null;
  import_profile_id: number | null;
  last_import_at: string | null;
  last_confirmed_balance_cents: number | null;
  iban: string | null; // @deprecated: use account_identifier instead
  account_identifier: string | null;
  account_identifier_type: "iban" | "us_routing_account" | "other";
  currency: string;
  /** Verrechnungskonto eines Depots: Was dort eingezahlt wird, gilt als gespart. */
  is_settlement: 0 | 1;
  is_archived: 0 | 1;
  is_deleted: 0 | 1;
  created_at: string;
}

export interface DepotPosition {
  id: number;
  asset_id: number;
  isin: string;
  name: string;
  shares_amount: string;
  purchase_price_cents: number;
  currency: string;
  source: DepotPositionSource;
  created_at: string;
  updated_at: string;
}

/** 'manual' = von Hand gepflegt, 'sync' = Bestand vom Anbieter, 'ledger' = aus Depot-Buchungen berechnet. */
export type DepotPositionSource = "manual" | "sync" | "ledger";

export type DepotTransactionType =
  | "buy"
  | "sell"
  | "dividend"
  | "interest"
  | "fee"
  | "tax"
  | "transfer_in"
  | "transfer_out"
  | "split";

export interface DepotTransaction {
  id: number;
  asset_id: number;
  /** yyyy-MM-dd */
  trade_date: string;
  type: DepotTransactionType;
  isin: string | null;
  name: string;
  /** Immer positiv, die Richtung steckt in `type`. Ausnahme 'split': Zu- bzw. Abgang mit Vorzeichen. */
  shares: string;
  /** Geldfluss inkl. Gebühren und Steuern: Kauf negativ, Verkauf und Dividende positiv. */
  amount_cents: number;
  fee_cents: number;
  tax_cents: number;
  currency: string;
  source: "manual" | "import" | "sync";
  external_id: string | null;
  fingerprint: string;
  note: string;
  created_at: string;
}

export interface SavingsPlan {
  id: number;
  asset_id: number;
  isin: string;
  name: string;
  /** Betrag je Ausführung inkl. Gebühr */
  amount_cents: number;
  fee_cents: number;
  interval_months: number;
  /** yyyy-MM-dd, bestimmt auch den Ausführungstag */
  start_date: string;
  booked_until: string | null;
  created_at: string;
}

export interface PortfolioTarget {
  kind: "class" | "security";
  /** Anlageklasse oder ISIN */
  key: string;
  /** Basispunkte, 10.000 = 100 % */
  weight_bp: number;
}

export interface WatchlistEntry {
  isin: string;
  name: string;
  created_at: string;
}

export type AssetClass = "etf" | "stock" | "bond" | "fund" | "crypto" | "commodity" | "other";

export interface Security {
  isin: string;
  name: string | null;
  asset_class: AssetClass;
  asset_class_source: "auto" | "manual";
  symbol: string | null;
  symbol_currency: string | null;
  quoted_at: string | null;
  history_from: string | null;
  /** Branche einer Aktie laut Kursanbieter */
  sector: string | null;
  sector_at: string | null;
  /** Von Hand gewählt: verhält sich wie dieser Index */
  index_key: string | null;
  splits_from: string | null;
  not_found_at: string | null;
  updated_at: string;
}

export type SyncProviderId = "enable_banking" | "comdirect" | "scalable" | "fints";
export type BankConnectionStatus = "active" | "expired" | "error";

export interface BankConnection {
  id: number;
  provider: SyncProviderId;
  name: string;
  status: BankConnectionStatus;
  config_json: string;
  valid_until: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  is_deleted: 0 | 1;
  created_at: string;
}

export interface BankConnectionAccount {
  id: number;
  connection_id: number;
  external_id: string;
  name: string;
  iban: string | null;
  kind: "cash" | "depot";
  currency: string;
  asset_id: number | null;
  last_synced_at: string | null;
}

export interface DepotPrice {
  isin: string;
  date_str: string;
  price_cents: number;
  currency: string;
  source: "manual" | "auto";
}

export interface AssetOwner {
  asset_id: number;
  person_id: number;
}

export interface PersonAlias {
  id: number;
  person_id: number;
  alias: string;
}

export interface ValueHistoryEntry {
  id: number;
  asset_id: number;
  valued_at: string;
  value_cents: number;
  source: ValueHistorySource;
}

export type CategoryDirection = "ausgabe" | "einnahme";

export interface Category {
  id: number;
  name: string;
  color: string;
  icon: string | null;
  direction: CategoryDirection;
  parent_id: number | null;
  is_template: 0 | 1;
  is_system: 0 | 1;
  is_hidden: 0 | 1;
  sort_order: number;
  is_deleted: 0 | 1;
  template_key: string | null;
  aliases?: string[]; // Join on category_aliases
}

export interface Tag {
  id: number;
  name: string;
  color: string;
  is_deleted: 0 | 1;
}

export type RuleField = "purpose" | "counterparty" | "amount" | "asset" | "custom" | "extra_field";
export type RuleOperator = "contains" | "equals" | "approx" | "greater_than" | "less_than" | "between";
export type RuleCreatedFrom = "manual" | "aufraeumen" | "vertrag";

/** Bedingungsgruppen einer Regel sind ODER-verknüpft, siehe thesarium-regelbuilder-erweiterung. */
export interface RuleConditionGroup {
  id: number;
  rule_id: number;
  group_order: number;
}

/** Bedingungen INNERHALB einer Gruppe sind UND-verknüpft. */
export interface RuleCondition {
  id: number;
  group_id: number;
  field: RuleField;
  custom_field_id: number | null;
  /** Gesetzt, wenn field='extra_field': Schlüssel aus transactions.extra_fields_json (Import-Custom-Spalten). */
  extra_field_key: string | null;
  operator: RuleOperator;
  value: string;
  /** Nur bei operator='between' gesetzt (oberes Ende des Bereichs). */
  value_to: string | null;
}

export type CustomFieldDataType = "text" | "integer" | "decimal" | "boolean" | "date" | "datetime";

export interface CustomField {
  id: number;
  name: string;
  data_type: CustomFieldDataType;
  sort_order: number;
  is_deleted: 0 | 1;
}

export interface TransactionCustomValue {
  transaction_id: number;
  custom_field_id: number;
  value: string;
}

export type CollectionStatus = "active" | "completed";

export interface Collection {
  id: number;
  name: string;
  is_goal: 0 | 1;
  target_cents: number | null;
  status: CollectionStatus;
  is_deleted: 0 | 1;
  created_at: string;
}

export type ContractInterval = "monthly" | "quarterly" | "yearly" | "irregular";
export type ContractStatus = "detected" | "confirmed" | "price_changed" | "paused" | "ended" | "suggested_ended";

export interface Contract {
  id: number;
  name: string;
  current_amount_cents: number;
  previous_amount_cents: number | null;
  amount_tolerance_percent: number;
  interval: ContractInterval;
  status: ContractStatus;
  category_id: number | null;
  merchant_id: number | null;
  detection_method: string | null;
  is_manual: 0 | 1;
  confidence: number | null;
  detected_at: string;
  is_dismissed: 0 | 1;
  is_deleted: 0 | 1;
  /** Letzter Tag für die Kündigung, wenn eingetragen */
  cancel_by: string | null;
  /** Nur bei gelöschten: von wem die Buchungen kamen, siehe senderOf in contractPatterns.ts */
  sender: string | null;
}

export interface RecurringPayment {
  id: number;
  name: string;
  typical_amount_cents: number;
  category_id: number | null;
  detected_at: string;
  is_dismissed: 0 | 1;
  is_deleted: 0 | 1;
}

export interface Rule {
  id: number;
  priority: number;
  category_id: number | null;
  tag_id: number | null;
  mark_as_transfer: 0 | 1;
  mark_as_saving: 0 | 1;
  sparzweck_id: number | null;
  created_from: RuleCreatedFrom;
  source_contract_id: number | null;
  merchant_id: number | null;
  created_at: string;
  is_deleted: 0 | 1;
}

export interface Transaction {
  id: number;
  asset_id: number;
  booking_date: string;
  value_date?: string | null;
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
  source: TransactionSource;
  external_id: string | null;
  /** Kennung der Buchung beim Sync-Anbieter (siehe Migration 035), unabhängig von external_id. */
  sync_id?: string | null;
  extra_fields_json: string | null;
  custom_values?: Record<number, string>; // custom_field_id -> value
  fingerprint: string;
  import_id: number | null;
  category_id: number | null;
  categorization_source: CategorizationSource;
  applied_rule_id: number | null;
  merchant_id?: number | null;
  categorization_confidence?: number | null;
  is_reviewed: 0 | 1;
  is_transfer: 0 | 1;
  transfer_pair_id: number | null;
  transfer_status: TransferStatus;
  is_saving: 0 | 1;
  sparzweck_id: number | null;
  exclude_from_stats: 0 | 1;
  contract_id: number | null;
  recurring_payment_id: number | null;
  /** Gehört die Buchung zum Depot? Dann steht hier, was dort geschah. */
  depot_kind?: DepotKind | null;
  /** Der Laden hinter PayPal, aus dem Aktivitätsbericht. Der Text der Bank bleibt in `counterparty`. */
  real_payee?: string | null;
  currency: string;
  is_deleted: 0 | 1;
  created_at: string;
}

export interface ImportRecord {
  id: number;
  asset_id: number;
  profile_id: number | null;
  filename: string;
  mode: ImportMode;
  status: ImportStatus;
  rows_read: number | null;
  rows_new: number | null;
  rows_updated: number | null;
  rows_skipped: number | null;
  rows_auto_categorized: number | null;
  error_message: string | null;
  created_at: string;
}

export interface HistoryLogEntry {
  id: number;
  action_type: string;
  description: string;
  payload_json: string;
  is_undoable: 0 | 1;
  created_at: string;
}

export type { SettingsMap } from "@/lib/settings/registry";

export type NotificationType =
  | "import_reminder"
  | "balance_mismatch"
  | "import_failed"
  | "contract_detected"
  | "price_change"
  | "contract_ended"
  | "transfer_detected"
  | "budget_80"
  | "budget_exceeded"
  | "sparzweck_reached"
  | "own_account_suggestion";

export type NotificationPriority = "info" | "warning" | "critical";

export interface NotificationItem {
  id: number;
  type: NotificationType;
  ref_table: string | null;
  ref_id: number | null;
  message: string;
  priority: NotificationPriority;
  is_read: 0 | 1;
  /** 1 = erledigt, 2 = von Hand weggeklickt */
  is_archived: 0 | 1 | 2;
  created_at: string;
}

export interface Operation {
  id: number;
  op_type: "insert" | "update" | "delete";
  entity_table: string;
  entity_id: number;
  payload_json: string;
  inverse_payload_json: string | null;
  batch_id: string;
  created_at: string;
  undone_at: string | null;
}


