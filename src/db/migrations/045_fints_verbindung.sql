-- migration 045 – Verbindungen über FinTS erlauben (docs/adr/012-fints.md).
--
-- SQLite kann eine CHECK-Regel nicht ändern, deshalb wird die Tabelle neu angelegt. Die neue Tabelle entsteht
-- unter anderem Namen und wird dann umbenannt, so zeigt bank_connection_accounts weiter auf bank_connections.

pragma foreign_keys = off;

create table bank_connections_neu (
    id integer primary key
  , provider text not null check (provider in ('enable_banking', 'comdirect', 'scalable', 'fints'))
  , name text not null
  , status text not null default 'active' check (status in ('active', 'expired', 'error'))
  , config_json text not null default '{}' -- nur Angaben ohne Geheimnis, z. B. Bankname und Land
  , valid_until text
  , last_sync_at text
  , last_error text
  , is_deleted integer not null default 0
  , created_at text not null default (datetime('now'))
);

insert into bank_connections_neu (id, provider, name, status, config_json, valid_until, last_sync_at, last_error, is_deleted, created_at)
select id, provider, name, status, config_json, valid_until, last_sync_at, last_error, is_deleted, created_at from bank_connections;

drop table bank_connections;
alter table bank_connections_neu rename to bank_connections;

pragma foreign_keys = on;
