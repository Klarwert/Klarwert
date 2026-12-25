-- Fehlende Indizes. Ohne sie durchsucht SQLite bei jeder einzelnen Buchung die ganze Tabelle:
-- beim Löschen (Verweise prüfen) und beim Erkennen von Umbuchungen (gleicher Betrag, nahes Datum).
create index if not exists idx_tx_transfer_pair on transactions(transfer_pair_id);
create index if not exists idx_tx_amount_date on transactions(amount_cents, booking_date);
create index if not exists idx_tx_date on transactions(booking_date);
create index if not exists idx_transaction_splits_tx on transaction_splits(transaction_id);
create index if not exists idx_collection_transactions_tx on collection_transactions(transaction_id);
