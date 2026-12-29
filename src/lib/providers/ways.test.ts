import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { FintsBank } from "@/lib/sync/providers/fints";
import { PROVIDERS, type Provider } from "./guides";
import { bankCodeOf, findFintsBank, firstWay, recommendWay, waysFor, WAY_PREFERENCES } from "./ways";

const BANKS = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../src-tauri/src/fints/banks.json"), "utf8")) as FintsBank[];
const provider = (id: string) => PROVIDERS.find((p) => p.id === id)!;
const ids = (p: Provider, banks = BANKS) => waysFor(p, banks).map((w) => w.id);
const recommend = (p: Provider, enableBankingReady = false, banks = BANKS) => recommendWay(waysFor(p, banks), { enableBankingReady })?.id;

describe("Wege zu den Daten", () => {
  it("nennt je Anbieter alle, die es gibt", () => {
    expect(ids(provider("dkb"))).toEqual(["enable_banking", "fints", "file"]);
    expect(ids(provider("c24"))).toEqual(["enable_banking", "file"]);
    expect(ids(provider("sparkasse"))).toEqual(["enable_banking", "fints", "file"]);
    expect(ids(provider("comdirect"))).toEqual(["comdirect", "fints", "file"]);
    expect(ids(provider("scalable"))).toEqual(["scalable", "file"]);
    expect(ids(provider("ing-depot"))).toEqual(["fints"]);
    expect(ids(provider("other-bank"))).toContain("fints");
    expect(ids(provider("trade-republic"))).toEqual(["file"]);
    expect(ids(provider("baader"))).toEqual([]);
  });

  it("zeigt FinTS nirgends, wenn die Registriernummer im Bau fehlt", () => {
    for (const p of PROVIDERS) expect(ids(p, []), p.name).not.toContain("fints");
  });

  it("kennt zu jedem Kürzel Banken, und jede Bank ist über einen Anbieter zu finden", () => {
    const groups = new Set(BANKS.map((b) => b.group));
    const used = new Set(PROVIDERS.flatMap((p) => (p.fints && p.fints !== "any" ? [p.fints] : [])));
    expect([...used].sort()).toEqual([...groups].sort());
  });
});

describe("Empfehlung", () => {
  it("nimmt die eigene Schnittstelle des Anbieters, sonst Enable Banking, sonst die Datei", () => {
    expect(recommend(provider("comdirect"))).toBe("comdirect");
    expect(recommend(provider("scalable"))).toBe("scalable");
    expect(recommend(provider("c24"))).toBe("enable_banking");
    expect(recommend(provider("trade-republic"))).toBe("file");
    expect(recommend(provider("ing-depot"))).toBe("fints");
    expect(recommend(provider("baader"))).toBeUndefined();
  });

  it("empfiehlt FinTS erst, wenn es mit der Bank nachweislich klappt, und nicht statt eines fertigen Zugangs", () => {
    const unproven = { ...provider("dkb"), fintsProven: false };
    const proven = { ...unproven, fintsProven: true };
    expect(recommend(unproven)).toBe("enable_banking");
    expect(recommend(proven)).toBe("fints");
    expect(recommend(proven, true)).toBe("enable_banking");
  });

  it("stellt den bevorzugten Weg nach oben, wo es ihn gibt", () => {
    const first = (id: string) =>
      WAY_PREFERENCES.map((preference) => {
        const ways = waysFor({ ...provider(id), fintsProven: false }, BANKS);
        return firstWay(ways, recommendWay(ways, { enableBankingReady: false }), preference)?.id;
      });
    expect(first("dkb")).toEqual(["enable_banking", "enable_banking", "fints", "file"]);
    expect(first("c24")).toEqual(["enable_banking", "enable_banking", "enable_banking", "file"]);
    expect(first("comdirect")).toEqual(["comdirect", "comdirect", "comdirect", "file"]);
    expect(first("trade-republic")).toEqual(["file", "file", "file", "file"]);
  });
});

describe("Bank finden", () => {
  it("liest die Bankleitzahl auch aus einer IBAN", () => {
    expect(bankCodeOf("DE02 1203 0000 0000 2020 51")).toBe("12030000");
    expect(bankCodeOf(" 720 500 00 ")).toBe("72050000");
    for (const unfinished of ["", "7205000", "DE02 1203 0000", "AT61 1904 3002 3457 3201", "Sparkasse"]) expect(bankCodeOf(unfinished), unfinished).toBeNull();
  });

  it("findet die richtige Filiale", () => {
    expect(findFintsBank("72050000", BANKS)?.name).toBe("Stadtsparkasse Augsburg");
    expect(findFintsBank("de02120300000000202051", BANKS)?.group).toBe("dkb");
    expect(findFintsBank("10011001", BANKS)).toBeNull();
  });
});
