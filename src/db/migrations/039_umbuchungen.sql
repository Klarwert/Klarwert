-- 039_umbuchungen.sql
-- Umbuchungen und Gespartes: abgelehnte Vorschläge merken, Einnahmen in eigenen Kategorien erkennen.

-- Empfänger, bei denen ein Vorschlag „eigenes Konto“ abgelehnt wurde (normalisierter Name)
create table if not exists dismissed_transfer_names (
    name text primary key
  , created_at text not null default (datetime('now'))
);

-- Eigene Hauptkategorien galten bisher immer als Ausgabe. Überwiegen darin die Eingänge, sind es Einnahmen.
update categories set direction = 'einnahme'
where parent_id is null and is_template = 0 and is_system = 0
  and (
    select coalesce(sum(t.amount_cents), 0) from transactions t
    where t.is_deleted = 0 and t.is_transfer = 0
      and (t.category_id = categories.id or t.category_id in (select child.id from categories child where child.parent_id = categories.id))
  ) > 0;
