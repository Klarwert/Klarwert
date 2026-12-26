-- migration 046 – Wer hinter einer PayPal-Zahlung steckt. Die Bank nennt oft nur „PayPal“, der
-- Aktivitätsbericht von PayPal kennt den Laden. Er kann vor der Buchung der Bank da sein, deshalb
-- bleiben seine Zahlungen hier liegen, bis die passende Buchung kommt.
create table if not exists payment_details (
  id integer primary key
, provider text not null
, code text not null -- transaktionscode des bezahldienstes
, paid_on text not null
, amount_cents integer not null
, name text not null
, item text
, transaction_id integer references transactions(id) on delete set null
);
create unique index if not exists idx_payment_details_code on payment_details(provider, code);
create index if not exists idx_payment_details_transaction on payment_details(transaction_id);

alter table transactions add column real_payee text;
