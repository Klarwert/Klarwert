-- Verlauf aller eingelesenen Dateien. Der Importordner erkennt daran, welche Dateien neu sind, und
-- `signature` (Spaltenköpfe) zusammen mit dem Konto, wohin die nächste Datei dieser Art gehört.
create table import_files (
  id integer primary key
, folder text not null check (folder in ('klarwert', 'downloads', 'manual'))
, name text not null
, size integer not null
, modified_ms integer not null
, signature text
, status text not null check (status in ('imported', 'waiting', 'failed', 'ignored'))
, reason text -- warum die Datei wartet oder nicht gelesen werden konnte
, kind text check (kind in ('account', 'depot'))
, asset_id integer references assets(id) on delete set null
, cash_asset_id integer references assets(id) on delete set null -- verrechnungskonto aus derselben depotdatei
, rows_new integer not null default 0
, rows_known integer not null default 0
, created_at text not null default (datetime('now'))
);
create unique index idx_import_files_file on import_files(folder, name, size, modified_ms);
create index idx_import_files_signature on import_files(signature);
