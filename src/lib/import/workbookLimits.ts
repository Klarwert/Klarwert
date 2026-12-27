import { strFromU8, unzipSync } from "fflate";

/** Die Datei ist zu groß oder täuscht eine Größe vor, an der sich Thesarium verschlucken würde. */
export class FileTooLargeError extends Error {
  constructor() {
    super("Die Datei ist zu groß.");
  }
}

const MAX_UNPACKED_BYTES = 150 * 1024 * 1024;
/** Mehr Zeilen und Spalten kennt auch Excel nicht. */
const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;
const MAX_CELLS = 5_000_000;

const ADDRESS = /^([A-Z]{0,3})(\d{1,7})$/i;
/** Zeilen und Zellen. In Anführungszeichen darf auch ein „>“ stehen. */
const TAG = /<(?:\w+:)?(row|c)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const POSITION = /\sr\s*=\s*(?:"([^"]*)"|'([^']*)')/;

/** Zeile und Spalte ab 1, bei einer ganzen Zeile ist die Spalte 0. Null, wenn keine Position dabeisteht. */
function positionOf(attributes: string): { row: number; column: number } | null {
  const found = POSITION.exec(attributes);
  if (!found) return null;
  const address = ADDRESS.exec(found[1] ?? found[2]);
  if (!address) throw new FileTooLargeError();
  const column = [...address[1].toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
  return { row: Number(address[2]), column };
}

/** Der Leser füllt Lücken auf: Es zählt das Rechteck bis zur letzten gefüllten Zelle, nicht die Zahl der Zellen. */
function assertReasonableSheet(xml: string): void {
  let [row, column, lastRow, lastColumn] = [0, 0, 0, 0];
  for (const [, tag, attributes] of xml.matchAll(TAG)) {
    const position = positionOf(attributes);
    if (tag === "row") {
      row = position?.row ?? row + 1;
      column = 0;
    } else {
      row = position?.row ?? row;
      column = position?.column ?? column + 1;
      if (!attributes.endsWith("/")) {
        lastRow = Math.max(lastRow, row);
        lastColumn = Math.max(lastColumn, column);
      }
    }
    if (row > MAX_ROW || column > MAX_COLUMN || lastRow * lastColumn > MAX_CELLS) throw new FileTooLargeError();
  }
}

/**
 * Eine Excel-Datei ist ein Zip-Archiv. Wenige Kilobyte können darin zu Gigabytes werden, und eine einzige
 * Zelle in Zeile vier Milliarden ließe den Leser alle Zeilen davor anlegen. Der Importordner öffnet Dateien
 * von selbst, deshalb wird das geprüft, bevor der eigentliche Leser die Datei bekommt.
 */
export function assertReasonableWorkbook(file: Uint8Array): void {
  let unpacked = 0;
  const parts = unzipSync(file, {
    filter: ({ name, originalSize }) => {
      unpacked += originalSize;
      if (unpacked > MAX_UNPACKED_BYTES) throw new FileTooLargeError();
      return /\.xml$/i.test(name);
    },
  });
  for (const bytes of Object.values(parts)) {
    const xml = strFromU8(bytes);
    if (xml.includes("sheetData")) assertReasonableSheet(xml);
  }
}
