-- migration 049 – Verlauf aller eingelesenen Dateien, jetzt mit „own“ für den eigenen Importordner.
create table file_history (
  id integer primary key
, folder text not null check (folder in ('own', 'downloads', 'manual'))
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
create unique index idx_file_history_file on file_history(folder, name, size, modified_ms);
create index idx_file_history_signature on file_history(signature);

insert into file_history (id, folder, name, size, modified_ms, signature, status, reason, kind, asset_id, cash_asset_id, rows_new, rows_known, created_at)
select id, case when folder in ('downloads', 'manual') then folder else 'own' end, name, size, modified_ms, signature, status, reason, kind, asset_id, cash_asset_id, rows_new, rows_known, created_at
from import_files;
drop table import_files;

update settings set value = 'own' where key = 'import_watch' and value not in ('off', 'downloads');
