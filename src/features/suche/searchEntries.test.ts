import { describe, expect, it } from "vitest";
import { searchEntries } from "@/features/suche/searchEntries";

const entries = [
  { id: "a", label: "Vermögen", keywords: "Konten Schulden" },
  { id: "b", label: "Rechner", keywords: "Mieten Kaufen Vermögensaufbau" },
  { id: "c", label: "Mein Vermögen 2" },
];
const ids = (query: string) => searchEntries(entries, query).map((e) => e.id);

describe("Schnellsuche", () => {
  it("findet ohne Umlaut und Großschreibung und stellt den Namensanfang nach vorn", () => {
    expect(ids("vermog")).toEqual(["a", "c", "b"]);
  });
  it("stellt Wortanfänge vor Treffer mitten im Wort", () => {
    const found = searchEntries([{ id: "a", label: "Übersicht" }, { id: "b", label: "Automatische Sicherungen" }, { id: "c", label: "Sicherung zurückholen" }], "sich");
    expect(found.map((e) => e.id)).toEqual(["c", "b", "a"]);
  });
  it("findet über Stichwörter, wenn alle Wörter passen", () => {
    expect(ids("kaufen mieten")).toEqual(["b"]);
    expect(ids("kaufen depot")).toEqual([]);
  });
  it("zeigt ohne Eingabe alles", () => expect(ids("  ")).toEqual(["a", "b", "c"]));
});
