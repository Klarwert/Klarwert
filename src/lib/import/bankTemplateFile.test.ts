import { describe, expect, it } from "vitest";
import { computeHeaderFingerprint } from "@/lib/import/fingerprint";
import { readBankTemplates } from "./bankTemplateFile";

const columns = { date: "Buchungstag", amount: "Betrag" };
const profile = { name: "Meine Bank", delimiter: ";", encoding: "utf-8", date_format: "dd.MM.yyyy", decimal_format: "de", headers: ["Buchungstag", "Betrag", "Notiz"] };

describe("Bankformate aus einer Datei", () => {
  it("liest die Liste aus dem Community-Repo und ein einzelnes Format von dort", () => {
    const entry = { ...profile, column_map: columns, status: "active", sample_rows: [["02.01.2026", "-12,34", ""]] };
    for (const file of [{ schema_version: 1, source_version: "2026-12", profiles: [entry] }, entry]) {
      expect(readBankTemplates(JSON.stringify(file))).toEqual([
        expect.objectContaining({ name: "Meine Bank", is_builtin: false, column_map_json: JSON.stringify(columns), header_fingerprint: computeHeaderFingerprint(profile.headers), import_all_columns: true }),
      ]);
    }
  });

  it("liest auch die ältere Form, ob die Zuordnung als Text oder als Objekt darin steht", () => {
    for (const column_map_json of [columns, JSON.stringify(columns)]) {
      const [template] = readBankTemplates(JSON.stringify({ import_profiles: [{ name: "Alt", column_map_json, import_all_columns: 0, date_format: null }] }));
      expect(template).toMatchObject({ name: "Alt", column_map_json: JSON.stringify(columns), import_all_columns: false, date_format: "dd.MM.yyyy", header_fingerprint: computeHeaderFingerprint(Object.values(columns)) });
    }
  });

  it("übernimmt nichts ohne Zuordnung der Spalten", () => {
    for (const file of [{}, { profiles: [] }, { profiles: [profile] }, { profiles: [{ ...profile, column_map_json: "kaputt" }] }, []]) expect(readBankTemplates(JSON.stringify(file))).toEqual([]);
    expect(() => readBankTemplates("kein JSON")).toThrow();
  });
});
