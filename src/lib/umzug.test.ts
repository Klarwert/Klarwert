import { expect, it } from "vitest";
import { takeOverStorage } from "@/lib/umzug";

/** So wenig, wie der Umzug braucht. In den Tests gibt es keinen Speicher des Browsers. */
function storageWith(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  const storage = {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
  return { map, storage };
}

it("übernimmt, was sich die Ansicht unter dem alten Namen gemerkt hat", () => {
  const { map, storage } = storageWith({
    "klarwert-look": "dunkel",
    "klarwert.transactions.showDepot": "1",
    "thesarium.transactions.showDepot": "0",
    klarwert_rechner_scenarios: "[]",
    fremd: "bleibt",
  });
  takeOverStorage(storage);
  expect(Object.fromEntries(map)).toEqual({ "thesarium-look": "dunkel", "thesarium.transactions.showDepot": "0", thesarium_rechner_scenarios: "[]", fremd: "bleibt" });
});
