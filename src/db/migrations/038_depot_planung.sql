-- 038_depot_planung.sql
-- Zielaufteilung, Sparpläne und Merkliste für den Depot-Bereich.

create table if not exists portfolio_targets (
    kind text not null check (kind in ('class', 'security'))
  , key text not null -- Anlageklasse oder ISIN
  , weight_bp integer not null check (weight_bp between 0 and 10000) -- Basispunkte, 10000 = 100 %
  , primary key (kind, key)
);

create table if not exists savings_plans (
    id integer primary key
  , asset_id integer not null references assets(id) on delete cascade
  , isin text not null
  , name text not null
  , amount_cents integer not null check (amount_cents > 0) -- inkl. Gebühr
  , fee_cents integer not null default 0
  , interval_months integer not null default 1 check (interval_months between 1 and 12)
  , start_date text not null -- yyyy-MM-dd, bestimmt den Ausführungstag
  , booked_until text -- letzte bereits eingetragene Ausführung
  , created_at text not null default (datetime('now'))
);

create table if not exists watchlist (
    isin text primary key
  , name text not null
  , created_at text not null default (datetime('now'))
);

alter table depot_transactions add column note text not null default '';
