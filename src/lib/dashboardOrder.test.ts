import { describe, expect, it } from "vitest";
import { mergeOrder, moveTo } from "@/lib/dashboardOrder";

const DEFAULTS = ["a", "b", "c", "d"] as const;

describe("Reihenfolge der Übersicht", () => {
  it("nimmt ohne eigene Reihenfolge die übliche", () => {
    expect(mergeOrder("", DEFAULTS)).toEqual(["a", "b", "c", "d"]);
  });
  it("behält die eigene, lässt Unbekanntes weg und stellt Neues hinter seinen Vorgänger", () => {
    expect(mergeOrder("d,a,weg,a,b", DEFAULTS)).toEqual(["d", "a", "b", "c"]);
    expect(mergeOrder("c,b", DEFAULTS)).toEqual(["a", "c", "d", "b"]);
  });
  it("verschiebt nach vorn und nach hinten an die Stelle des Ziels", () => {
    expect(moveTo(DEFAULTS, "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveTo(DEFAULTS, "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(DEFAULTS, "a", "a")).toEqual(["a", "b", "c", "d"]);
  });
});
