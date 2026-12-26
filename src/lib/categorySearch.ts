import type { Category } from "@/db/types";
import i18n from "@/i18n";

/** Findet Kategorien auch unter Wörtern, die nicht im Namen stehen: „Dividende“ führt zu Kapitaleinkommen, „Aktien“ zu Wertpapieranlage. */

type Searchable = Pick<Category, "template_key" | "aliases">;

export const fold = (text: string): string => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** Mitgelieferte Wörter aus `synonyms.json`, das treffendste zuerst, dann die selbst eingetragenen. */
export function categorySynonyms({ template_key, aliases }: Searchable): string[] {
  const builtin = template_key ? i18n.t(`synonyms:${template_key}`, { defaultValue: "" }).split(", ").filter(Boolean) : [];
  return [...builtin, ...(aliases ?? [])];
}

export interface CategoryHit {
  /** 0 bis 1. Ein Treffer im Namen zählt mehr als einer in der Hauptkategorie, der mehr als ein Synonym. */
  score: number;
  /** Das Wort, über das die Kategorie gefunden wurde, wenn es nicht in ihrem Namen steht */
  synonym: string | null;
}

/** „Aktienkauf“ soll „Aktien“ finden. Kürzere Wörter träfen zu viel. */
const MIN_STEM = 5;

function hitFor(word: string, name: string, label: string, synonyms: string[]): CategoryHit | null {
  if (name.startsWith(word)) return { score: 1, synonym: null };
  if (name.includes(word)) return { score: 0.9, synonym: null };
  if (label.includes(word)) return { score: 0.7, synonym: null };
  const parts = synonyms.map((synonym) => fold(synonym).split(/[^\p{L}\p{N}]+/u));
  const exact = parts.findIndex((list) => list.includes(word));
  const position = exact >= 0 ? exact : parts.findIndex((list) => list.some((part) => part.startsWith(word) || (part.length >= MIN_STEM && word.startsWith(part))));
  // „Depot“ meint eher die Wertpapiere als die „Depotgebühren“.
  return position < 0 ? null : { score: (exact >= 0 ? 0.6 : 0.4) - Math.min(position, 30) / 100, synonym: synonyms[position] };
}

/** `label` enthält auch die Hauptkategorie: „wohnen“ findet Miete und Strom. Mehrere Wörter müssen alle passen. */
export function matchCategory(category: Searchable, name: string, label: string, search: string): CategoryHit | null {
  const words = fold(search).split(/\s+/).filter(Boolean);
  const synonyms = categorySynonyms(category);
  const hits = words.map((word) => hitFor(word, fold(name), fold(label), synonyms));
  if (hits.some((hit) => hit === null)) return null;
  return (hits as CategoryHit[]).reduce((worst, hit) => (hit.score < worst.score ? hit : worst), { score: 1, synonym: null });
}
