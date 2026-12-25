-- Abgestimmte Kategoriefarben passend zum neuen Design. Nur mitgelieferte Kategorien, die noch
-- ihre ursprüngliche Farbe haben; selbst gewählte Farben bleiben unverändert.
update categories
set color = case lower(color)
    when '#1d4750' then '#3b74b8'
    when '#2f6b63' then '#3b74b8'
    when '#b79a5b' then '#c4932c'
    when '#c9a44f' then '#c4932c'
    when '#6f9a6d' then '#7ca05a'
    when '#7aa662' then '#7ca05a'
    when '#4e8d7c' then '#c06a88'
    when '#3f7d4e' then '#3f7f5c'
    when '#6b7a80' then '#6468b4'
    when '#5f7a9e' then '#6468b4'
    when '#c07a4a' then '#bd6c34'
    when '#4a6fa5' then '#2a97b3'
    when '#2e6e5e' then '#4faa88'
    when '#8a5fa0' then '#8a5296'
    when '#3e8fa3' then '#2b8a8a'
    when '#55606a' then '#7c8a8e'
    when '#9aa4a8' then '#9ca8ab'
    else color
end
where is_template = 1 or is_system = 1;
