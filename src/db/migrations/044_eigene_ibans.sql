-- migration 044 – Kontonummern auf den eigenen Namen, die laut Nutzer nicht dazugehören sollen.
-- Thesarium fragt dann nicht noch einmal danach.
create table if not exists dismissed_own_ibans (
  iban text primary key
);

-- Die alten Meldungen nannten weder Kontonummer noch Buchungen. Eine neue fasst alle zusammen.
update notifications set is_archived = 1 where type = 'own_account_suggestion' and is_archived = 0;
