-- Ausschüttungen je Stück: Damit zeigen Vergleiche die ganze Rendite und nicht nur den Kurs.
create table security_dividends (
  isin text not null
, ex_date text not null -- yyyy-MM-dd
, amount_cents real not null
, currency text not null
, primary key (isin, ex_date)
);

alter table securities add column quoted_at text; -- Börsenzeit des neuesten Kurses (UTC)
alter table securities add column history_from text; -- ab wann Kurse schon einmal angefragt wurden
