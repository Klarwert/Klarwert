const ISO_START = /^\d{4}-\d{2}-\d{2}(?!\d)/;
const LOCAL_START = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/;

/** Eine Uhrzeit dahinter stört nicht. */
export function isParsableDate(value: string | undefined): boolean {
  const v = (value ?? "").trim();
  return ISO_START.test(v) || LOCAL_START.test(v);
}

const DE_AMOUNT = /^-?\d{1,3}(\.\d{3})*(,\d{1,2})?$|^-?\d+(,\d{1,2})?$/;
const EN_AMOUNT = /^-?\d{1,3}(,\d{3})*(\.\d{1,2})?$|^-?\d+(\.\d{1,2})?$/;

export function isNumericAmount(value: string | undefined): boolean {
  const v = (value ?? "").trim().replace(/^\+/, "").replace(/\s*€?$/, "");
  return DE_AMOUNT.test(v) || EN_AMOUNT.test(v);
}

/**
 * Jahr oder Tag zuerst erkennt der Parser selbst. Offen bleibt nur, ob in Datumsangaben mit
 * Schrägstrich der Monat vorn steht. Das gilt, wenn ein Wert über 12 es beweist.
 */
export function detectDateFormat(rows: string[][]): string | null {
  const dates = rows.flat().map((v) => v.trim()).filter(isParsableDate);
  if (dates.length === 0) return null;
  if (dates.every((v) => ISO_START.test(v))) return "yyyy-MM-dd";
  const slashed = dates.map((v) => LOCAL_START.exec(v)).filter((m) => m !== null && m[2] === "/");
  if (slashed.some((m) => Number(m?.[3]) > 12)) return "MM/dd/yyyy";
  return "dd.MM.yyyy";
}

export function detectDecimalFormat(rows: string[][]): "de" | "en" {
  let deVotes = 0;
  let enVotes = 0;
  for (const row of rows) {
    for (const cell of row) {
      const v = (cell ?? "").trim();
      if (DE_AMOUNT.test(v)) deVotes += 1;
      else if (EN_AMOUNT.test(v)) enVotes += 1;
    }
  }
  return enVotes > deVotes ? "en" : "de";
}

/** Zählt über mehrere Zeilen, denn vor der Kopfzeile stehen oft Titel und Kontodaten. */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const lines = text.split(/\r?\n/, 30);
  const count = (delimiter: string) => Math.max(...lines.map((line) => line.replace(/"[^"]*"/g, "").split(delimiter).length - 1));
  const best = ([";", ",", "\t"] as const).map((d) => ({ d, n: count(d) })).sort((x, y) => y.n - x.n)[0];
  return best.n > 0 ? best.d : ";";
}

export function detectEncoding(buffer: ArrayBuffer): "utf-8" | "windows-1252" {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}
