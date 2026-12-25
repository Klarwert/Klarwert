import { saveFile } from "./saveFile";

const NUMBER = /^[+-]?[\d.,]+$/;

function escapeCsvCell(value: string): string {
  // Ein Verwendungszweck wie "=HYPERLINK(...)" darf in Excel nicht als Formel ausgeführt werden.
  const safe = /^[=+\-@\t\r]/.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(";")).join("\r\n");
}

export function saveCsv(name: string, csv: string): Promise<boolean> {
  // Das unsichtbare Zeichen am Anfang sagt Excel, dass Umlaute als UTF-8 gespeichert sind.
  return saveFile(name, "csv", `\uFEFF${csv}`);
}
