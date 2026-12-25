/** Ein Ziel der Schnellsuche. `keywords` sind weitere Wörter, unter denen man es sucht. */
export interface SearchEntry {
  id: string;
  label: string;
  keywords?: string;
}

const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** 0 Name beginnt so, 1 ein Wort im Namen beginnt so, 2 steht irgendwo im Namen, 3 nur ein Stichwort passt. */
export function rankEntry(entry: SearchEntry, query: string): number {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const label = fold(entry.label);
  if (words.length === 0 || label.startsWith(words[0])) return 0;
  if (!words.every((word) => label.includes(word))) return 3;
  return label.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(words[0])) ? 1 : 2;
}

/** Alle Wörter müssen vorkommen, im Namen oder in den Stichwörtern. Die besten Treffer stehen vorn. */
export function searchEntries<T extends SearchEntry>(entries: T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries
    .filter((entry) => {
      const text = fold(`${entry.label} ${entry.keywords ?? ""}`);
      return words.every((word) => text.includes(word));
    })
    .map((entry) => ({ entry, rank: rankEntry(entry, query) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry);
}
