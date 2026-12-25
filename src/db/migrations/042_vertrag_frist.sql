-- Bis wann ein Vertrag gekündigt sein muss. Vom Nutzer eingetragen, die App erinnert vorher daran.
alter table contracts add column cancel_by text;
