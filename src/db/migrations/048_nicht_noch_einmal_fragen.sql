-- migration 048 – Was Thesarium sich merkt, um nicht noch einmal zu fragen.
alter table securities add column not_found_at text; -- wann der kursanbieter dieses wertpapier zuletzt nicht kannte
alter table contracts add column sender text; -- absender eines gelöschten vertrags, damit er nicht wieder vorgeschlagen wird
