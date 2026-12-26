-- Buchungen auf dem Verrechnungskonto, die zum Depot gehören:
-- buy, sell, dividend, interest, fee, tax, dazu deposit und withdrawal zwischen Bank und Broker.
alter table transactions add column depot_kind text;

-- 1 = Verrechnungskonto eines Depots. Was dort eingezahlt wird, gilt als gespart.
alter table assets add column is_settlement integer not null default 0;

-- Abgerufene und aus Broker-Dateien gelesene Buchungen haben im Depot dieselbe Kennung.
update transactions set depot_kind = d.type
from depot_transactions d
where d.external_id = transactions.sync_id
  and transactions.sync_id is not null
  and transactions.source = 'import'
  and d.type in ('buy', 'sell', 'dividend', 'interest', 'fee', 'tax');

update transactions set depot_kind = case counterparty
    when 'Scalable Einzahlung' then 'deposit' when 'Scalable Auszahlung' then 'withdrawal'
    when 'Scalable Ausschüttung' then 'dividend' when 'Scalable Gebühr' then 'fee'
    when 'Scalable Steuer' then 'tax' when 'Scalable Steuererstattung' then 'tax'
    else 'interest' end
where depot_kind is null and sync_id is not null
  and counterparty in ('Scalable Einzahlung', 'Scalable Auszahlung', 'Scalable Ausschüttung', 'Scalable Gebühr',
    'Scalable Steuer', 'Scalable Steuererstattung', 'Scalable Zinsen', 'Trade Republic Zinsen');

-- Ein Konto, auf das Gehalt kommt, ist ein Alltagskonto, auch wenn von ihm Wertpapiere gekauft werden.
update assets set is_settlement = 1
where account_type = 'giro'
  and id in (select asset_id from transactions where depot_kind in ('buy', 'sell') and is_deleted = 0)
  and id not in (
    select t.asset_id from transactions t join categories c on c.id = t.category_id
    where c.template_key = 'einnahmen.gehalt' and t.is_deleted = 0);

create index if not exists idx_tx_depot_kind on transactions(depot_kind) where depot_kind is not null;
