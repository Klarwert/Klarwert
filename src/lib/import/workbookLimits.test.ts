import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { detectHeaderRowIndex, parseRawGrid } from "@/lib/import/parseFile";
import { readBrokerFiles } from "@/lib/import/readBrokerFiles";
import { assertReasonableWorkbook, FileTooLargeError } from "@/lib/import/workbookLimits";

const sheet = (rows: string, name = "xl/worksheets/sheet1.xml") => zipSync({ [name]: strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`) });
const asFile = (bytes: Uint8Array, name = "auszug.xlsx") => new File([new Uint8Array(bytes)], name);

describe("Grenzen für Excel-Dateien", () => {
  it("lässt gewöhnliche Dateien durch", () => {
    const sample = path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__", "sample.xlsx");
    expect(() => assertReasonableWorkbook(readFileSync(sample))).not.toThrow();
    // Tabellenprogramme nennen oft noch die letzte mögliche Zeile, ohne dass etwas darin steht.
    const formatted = '<row r="1"><c r="A1"><v>1</v></c><c r="XFD1" s="3"/></row><row r="1048576" customFormat="1"/>';
    expect(() => assertReasonableWorkbook(sheet(formatted))).not.toThrow();
    expect(() => assertReasonableWorkbook(sheet("<row><c><v>1</v></c><c><v>2</v></c></row>"))).not.toThrow();
  });

  it.each([
    ["eine Zeile weit hinter dem Ende", '<row r="4000000000"><c><v>1</v></c></row>'],
    ["eine Zelle weit hinter dem Ende", '<row><c r="A99999999999"><v>1</v></c></row>'],
    ["zu viele Spalten", '<row><c r="ZZZ1"><v>1</v></c></row>'],
    ["zwei Zellen, die ein riesiges Rechteck aufspannen", '<row r="1"><c r="XFD1"><v>1</v></c></row><row r="1000000"><c r="A1000000"><v>1</v></c></row>'],
    ["eine verschleierte Zeilennummer", '<row r="&#52;000000000"><c><v>1</v></c></row>'],
    ["ein Zeichen, das den Tag scheinbar beendet", '<row spans=">" r="4000000000"><c><v>1</v></c></row>'],
    ["einen Namensraum", '<x:row r="4000000000"><x:c><x:v>1</x:v></x:c></x:row>'],
  ])("lehnt %s ab, bevor der Leser die Datei sieht", async (_, rows) => {
    await expect(parseRawGrid(asFile(sheet(rows)))).rejects.toBeInstanceOf(FileTooLargeError);
    await expect(parseRawGrid(asFile(sheet(rows, "xl/anders/blatt.xml")))).rejects.toBeInstanceOf(FileTooLargeError);
  });

  it("entpackt keine Zip-Bombe", async () => {
    const zeros = new Uint8Array(80 * 1024 * 1024);
    const bomb = zipSync({ "xl/a.bin": zeros, "xl/b.bin": zeros }, { level: 9 });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await expect(parseRawGrid(asFile(bomb))).rejects.toBeInstanceOf(FileTooLargeError);
    await expect(readBrokerFiles([asFile(bomb)])).rejects.toMatchObject({ problem: "size" });
  });

  it("lässt sich von einer erfundenen Größe im Verzeichnis nicht täuschen", async () => {
    const bomb = zipSync({ "xl/worksheets/sheet1.xml": new Uint8Array(200 * 1024 * 1024).fill(32) }, { level: 9 });
    // Das Verzeichnis am Ende der Datei behauptet, es wären entpackt nur 1.000 Byte. Mehr wird dann auch nicht entpackt.
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    for (let i = 0; i < bomb.length - 4; i += 1) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 1000, true);
    const started = performance.now();
    await expect(parseRawGrid(asFile(bomb))).rejects.toBeInstanceOf(Error);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("liest einen großen echten Auszug", async () => {
    const cell = (column: string, row: number, text: string) => `<c r="${column}${row}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const rows = Array.from({ length: 20_000 }, (_, i) => `<row r="${i + 1}">${cell("A", i + 1, "02.03.2026")}${cell("B", i + 1, "REWE")}${cell("C", i + 1, "-12,50")}</row>`);
    const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const big = zipSync({
      "xl/workbook.xml": strToU8(`<workbook xmlns:r="${relation}"><sheets><sheet name="Umsätze" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`),
    });
    const { grid } = await parseRawGrid(asFile(big));
    expect(grid).toHaveLength(20_000);
    expect(grid[19_999]).toEqual(["02.03.2026", "REWE", "-12,50"]);
  });

  it("öffnet nichts, was größer als 20 MB ist", async () => {
    await expect(parseRawGrid(asFile(new Uint8Array(20 * 1024 * 1024 + 1), "auszug.csv"))).rejects.toBeInstanceOf(FileTooLargeError);
  });

  it("findet die Kopfzeile auch in sehr langen Dateien schnell", () => {
    // Jede Zeile sieht wie eine Kopfzeile aus, erst die letzte ist breiter.
    const grid = [...Array.from({ length: 200_000 }, () => ["foo", "bar"]), ["a", "b", "c"]];
    const started = performance.now();
    expect(detectHeaderRowIndex(grid)).toBe(200_000);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
