import { describe, it, expect } from "vitest";
import { autoDetectDataType, STEP_DOT_INDEX, NEW_ACCOUNT_VALUE, SKIP_ACCOUNT_VALUE } from "./useImportWizard";

describe("useImportWizard helpers & constants", () => {
  it("exports expected sentinel values", () => {
    expect(NEW_ACCOUNT_VALUE).toBe("__new__");
    expect(SKIP_ACCOUNT_VALUE).toBe("__skip__");
  });

  it("maps wizard steps to step dot indices correctly", () => {
    expect(STEP_DOT_INDEX.file).toBe(0);
    expect(STEP_DOT_INDEX.headerConfirm).toBe(0);
    expect(STEP_DOT_INDEX.mapping).toBe(1);
    expect(STEP_DOT_INDEX.accountMapping).toBe(1);
    expect(STEP_DOT_INDEX.preview).toBe(2);
    expect(STEP_DOT_INDEX.progress).toBe(3);
    expect(STEP_DOT_INDEX.result).toBe(4);
  });

  describe("autoDetectDataType", () => {
    it("returns 'text' for empty rows or empty values", () => {
      expect(autoDetectDataType(0, [])).toBe("text");
      expect(autoDetectDataType(0, [[""], ["   "]])).toBe("text");
    });

    it("detects boolean columns", () => {
      const rows = [["ja"], ["nein"], ["wahr"], ["falsch"]];
      expect(autoDetectDataType(0, rows)).toBe("boolean");
    });

    it("detects date columns (DD.MM.YYYY or YYYY-MM-DD)", () => {
      const germanDates = [["01.01.2024"], ["15.06.2024"]];
      expect(autoDetectDataType(0, germanDates)).toBe("date");

      const isoDates = [["2024-01-01"], ["2024-06-15"]];
      expect(autoDetectDataType(0, isoDates)).toBe("date");
    });

    it("detects datetime columns", () => {
      const germanDatetimes = [["01.01.2024 14:30"], ["15.06.2024 09:15"]];
      expect(autoDetectDataType(0, germanDatetimes)).toBe("datetime");

      const isoDatetimes = [["2024-01-01T14:30"], ["2024-06-15T09:15"]];
      expect(autoDetectDataType(0, isoDatetimes)).toBe("datetime");
    });

    it("detects integer columns", () => {
      const rows = [["1"], ["-42"], ["1000"]];
      expect(autoDetectDataType(0, rows)).toBe("integer");
    });

    it("detects decimal columns", () => {
      const germanDecimals = [["12,50"], ["-1.250,99"], ["0,05"]];
      expect(autoDetectDataType(0, germanDecimals)).toBe("decimal");

      const dotDecimals = [["12.50"], ["-1250.99"], ["0.05"]];
      expect(autoDetectDataType(0, dotDecimals)).toBe("decimal");
    });

    it("falls back to text for mixed or unspecific values", () => {
      const mixed = [["12,50"], ["Supermarkt Einkauf"], ["15.06.2024"]];
      expect(autoDetectDataType(0, mixed)).toBe("text");
    });
  });
});
