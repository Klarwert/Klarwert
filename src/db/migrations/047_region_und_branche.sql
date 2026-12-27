-- migration 047 – Region und Branche je Wertpapier, dazu Aktiensplits vom Kursanbieter.
alter table securities add column sector text; -- branche einer aktie laut kursanbieter
alter table securities add column sector_at text; -- wann zuletzt danach gefragt wurde, auch ohne ergebnis
alter table securities add column index_key text; -- von hand: verhält sich wie dieser index
alter table securities add column splits_from text; -- ab diesem tag sind aktiensplits bekannt und die kurse darum bereinigt

-- nur von Hand eingetragene Anteile, alles andere rechnet Thesarium beim Anzeigen aus
create table if not exists security_exposure (
  isin text not null
, kind text not null check (kind in ('country', 'sector'))
, key text not null
, weight_bp integer not null check (weight_bp between 1 and 10000)
, primary key (isin, kind, key)
);

create table if not exists stock_splits (
  isin text not null
, ex_date text not null
, ratio real not null check (ratio > 0)
, is_dismissed integer not null default 0 check (is_dismissed in (0, 1)) -- „stimmt so“, nicht mehr nachfragen
, primary key (isin, ex_date)
);
