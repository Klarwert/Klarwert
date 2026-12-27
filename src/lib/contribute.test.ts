import { describe, expect, it } from "vitest";
import { bankProfileFileUrl, bankProfileIssueUrl, buildBankProfile, MAX_URL_LENGTH, reportUrl, systemName } from "./contribute";
import { looksPersonal } from "./personalData";
import type { FileFormat } from "./import/fileFormat";

const format = (headers: string[]): FileFormat => ({
  file: {
    headers,
    rows: [["24.12.2026", "-1.234,56", "Erika Mustermann", "Miete Dezember", "DE02120300000000202051"]],
    detected: { encoding: "windows-1252", delimiter: ";", decimalFormat: "de", dateFormat: "dd.MM.yyyy" },
  },
  roles: { 0: "date", 1: "amount", 2: "counterparty", 3: "purpose", 4: "keep" },
  profileId: null,
  profileName: null,
  splitPurpose: false,
  certain: true,
  edited: false,
  balanceHint: null,
});
const HEADERS = ["Buchungstag", "Umsatz", "Empfänger", "Zweck", "IBAN"];

describe("Bankdatei vorschlagen", () => {
  it("teilt den Aufbau, aber keine einzige Buchung", () => {
    const profile = buildBankProfile(format(HEADERS), " Müller Bank ")!;
    expect(profile.column_map).toEqual({ date: "Buchungstag", amount: "Umsatz", counterparty: "Empfänger", purpose: "Zweck" });
    expect(profile.sample_rows).toEqual([["02.01.2026", "-12,34", "Musterladen", "Einkauf Beispiel", ""]]);
    const shared = decodeURIComponent(bankProfileIssueUrl(profile) + bankProfileFileUrl(profile));
    for (const secret of ["Erika", "1.234", "Miete", "DE02", "24.12"]) expect(shared).not.toContain(secret);
    expect(shared).toContain("muller-bank.json");
  });

  it("lehnt Spaltennamen ab, in denen Buchungsdaten stehen", () => {
    expect(buildBankProfile(format(["24.12.2026", "Umsatz", "Empfänger", "Zweck", "IBAN"]), "X")).toBeNull();
    expect(buildBankProfile(format(["Tag", "-1.234,56", "Empfänger", "Zweck", "IBAN"]), "X")).toBeNull();
    expect(buildBankProfile(format(["Tag", "Umsatz", "Empfänger", "Zweck", "DE02120300000000202051"]), "X")).toBeNull();
  });
});

describe("Fehler und Ideen", () => {
  it("füllt das Formular aus und bleibt unter der Längengrenze", () => {
    const url = reportUrl("bug", "Import klappt nicht\nNach dem Klick kam nichts.", "0.2.0");
    expect(url).toContain("template=bug_report.yml");
    expect(decodeURIComponent(url)).toContain("title=Fehler: Import klappt nicht&");
    const long = reportUrl("idea", "ä & ö ".repeat(3000), "0.2.0");
    expect(long.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    expect(() => decodeURIComponent(long)).not.toThrow();
  });

  it("erkennt Kontodaten im Text", () => {
    expect(looksPersonal("Konto DE02 1203 0000 0000 2020 51 geht nicht")).toBe(true);
    expect(looksPersonal("Schreib an erika@example.org")).toBe(true);
    expect(looksPersonal("Seit Version 0.2.0 fehlen am 24.12.2026 zwei Buchungen über 1.234,56 €")).toBe(false);
  });

  it("nennt das Betriebssystem so wie das Formular", () => {
    expect(systemName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macOS");
    expect(systemName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
    expect(systemName("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
  });
});
