import { describe, expect, it } from "vitest";
import { PROVIDERS, searchProviders } from "@/lib/providers/guides";

describe("Anleitungen", () => {
  it("jeder Anbieter ist eindeutig und in beiden Sprachen beschrieben", () => {
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    expect(new Set(PROVIDERS.map((p) => p.name)).size).toBe(PROVIDERS.length);
    for (const { name, steps, note } of PROVIDERS) {
      expect(steps.length, name).toBeGreaterThan(0);
      for (const text of [...steps, ...(note ? [note] : [])]) {
        expect(text.every((t) => t.trim().length > 10), name).toBe(true);
        expect(text[0], name).not.toBe(text[1]);
      }
    }
  });

  it("findet Anbieter auch über andere Namen und ohne Umlaute", () => {
    const names = (query: string) => searchProviders(query).map((p) => p.name);
    expect(names("ing")[0]).toBe("ING");
    expect(names("diba")).toEqual(["ING", "ING Depot"]);
    expect(names("raiffeisen")).toContain("Volksbank / Raiffeisenbank");
    expect(names("Santander")).toEqual(["Openbank (früher Santander)"]);
    expect(names("gibtsnicht")).toEqual([]);
  });
});
