-- 035_sync_und_portfolio.sql
-- Automatische Synchronisierung (Bankverbindungen) und Depot-Buchungen für die Renditeberechnung.
-- Zugangsdaten (Schlüssel, Client-Secrets, Sitzungen) stehen NIE in diesen Tabellen, sondern
-- ausschließlich im Schlüsselbund des Betriebssystems, siehe docs/adr/010-konten-synchronisierung.md.

create table if not exists bank_connections (
    id integer primary key
  , provider text not null check (provider in ('enable_banking', 'comdirect', 'scalable'))
  , name text not null
  , status text not null default 'active' check (status in ('active', 'expired', 'error'))
  , config_json text not null default '{}' -- nur Angaben ohne Geheimnis, z. B. Bankname und Land
  , valid_until text
  , last_sync_at text
  , last_error text
  , is_deleted integer not null default 0
  , created_at text not null default (datetime('now'))
);

create table if not exists bank_connection_accounts (
    id integer primary key
  , connection_id integer not null references bank_connections(id) on delete cascade
  , external_id text not null
  , name text not null
  , iban text
  , kind text not null check (kind in ('cash', 'depot'))
  , currency text not null default 'EUR'
  , asset_id integer references assets(id) on delete set null
  , last_synced_at text
  , unique (connection_id, external_id)
);

create index if not exists idx_bank_connection_accounts_asset on bank_connection_accounts(asset_id);

-- Kennung der Buchung beim Sync-Anbieter. Getrennt von external_id (Kennung aus der CSV-Datei),
-- damit CSV-Import und Synchronisierung dieselbe Buchung führen können, ohne sich zu überschreiben.
alter table transactions add column sync_id text;
create index if not exists idx_transactions_sync_id on transactions(asset_id, sync_id);

create table if not exists depot_transactions (
    id integer primary key
  , asset_id integer not null references assets(id) on delete cascade
  , trade_date text not null -- yyyy-MM-dd
  , type text not null check (type in ('buy', 'sell', 'dividend', 'interest', 'fee', 'tax', 'transfer_in', 'transfer_out', 'split'))
  , isin text
  , name text not null default ''
  , shares text not null default '0' -- String für präzise Dezimalzahlen, wie depot_positions.shares_amount
  , amount_cents integer not null default 0 -- Geldfluss inkl. Gebühren und Steuern: Kauf negativ, Verkauf/Dividende positiv
  , fee_cents integer not null default 0
  , tax_cents integer not null default 0
  , currency text not null default 'EUR'
  , source text not null default 'manual' check (source in ('manual', 'import', 'sync'))
  , external_id text
  , fingerprint text not null
  , created_at text not null default (datetime('now'))
);

create index if not exists idx_depot_transactions_asset on depot_transactions(asset_id, trade_date);
create index if not exists idx_depot_transactions_isin on depot_transactions(isin);

-- Stammdaten je Wertpapier: Kurssymbol und Anlageklasse werden nur einmal ermittelt.
create table if not exists securities (
    isin text primary key
  , name text
  , asset_class text not null default 'other' check (asset_class in ('etf', 'stock', 'bond', 'fund', 'crypto', 'commodity', 'other'))
  , asset_class_source text not null default 'auto' check (asset_class_source in ('auto', 'manual'))
  , symbol text
  , symbol_currency text
  , updated_at text not null default (datetime('now'))
);

-- 'manual' = von Hand gepflegt, 'sync' = Bestand vom Anbieter, 'ledger' = aus Depot-Buchungen berechnet
alter table depot_positions add column source text not null default 'manual';
