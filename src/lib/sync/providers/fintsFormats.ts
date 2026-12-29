import { toUnitPriceCents } from "@/lib/money";
import type { SyncCashTransaction, SyncDepotPosition } from "../types";
import { cleanText, firstValidDate, toCents } from "./shared";

/** Dateiformate, in denen Banken über FinTS antworten: camt.052 (XML), MT940 und für Depots MT535. */

// --- camt.052 --------------------------------------------------------------------

const MAX_NAME_LENGTH = 70;

/** Geht den Pfad über die Namen der Elemente. Der Namensraum unterscheidet sich je Fassung. */
function children(node: Element, path: string): Element[] {
  return path.split("/").reduce<Element[]>((nodes, name) => nodes.flatMap((n) => [...n.children].filter((c) => c.localName === name)), [node]);
}

const textAt = (node: Element, ...paths: string[]): string | null => {
  for (const path of paths) {
    const text = children(node, path)[0]?.textContent?.trim();
    if (text) return text;
  }
  return null;
};

export function parseCamt(xml: string): SyncCashTransaction[] {
  const root = new DOMParser().parseFromString(xml, "text/xml").documentElement;
  if (root.localName !== "Document") throw new Error("Die Umsätze sind kein camt-Dokument");
  return [...root.children].flatMap((message) => [...children(message, "Rpt"), ...children(message, "Stmt")]).flatMap((report) => children(report, "Ntry").flatMap(readEntry));
}

function readEntry(entry: Element): SyncCashTransaction[] {
  const amount = children(entry, "Amt")[0];
  const status = textAt(entry, "Sts/Cd", "Sts");
  const bookingDate = firstValidDate(textAt(entry, "BookgDt/Dt", "BookgDt/DtTm"), textAt(entry, "ValDt/Dt", "ValDt/DtTm"));
  const cents = toCents(Number(amount?.textContent));
  // Vorgemerktes ändert sich noch, und Fremdwährungen rechnet Thesarium nicht um.
  if (status === "PDNG" || amount?.getAttribute("Ccy") !== "EUR" || !bookingDate || !Number.isFinite(cents) || cents === 0) return [];

  const outgoing = textAt(entry, "CdtDbtInd") === "DBIT";
  // Bei einer Sammelbuchung zählt die Summe, die einzelnen Empfänger stehen nicht auf dem Konto.
  const details = children(entry, "NtryDtls/TxDtls");
  const detail = details.length === 1 ? details[0] : null;
  const side = outgoing ? "Cdtr" : "Dbtr";
  const info = cleanText(textAt(entry, "AddtlNtryInf"));
  const purpose = detail ? cleanText(...children(detail, "RmtInf/Ustrd").map((u) => u.textContent)) : null;
  return [
    {
      syncId: null,
      bookingDate,
      valueDate: firstValidDate(textAt(entry, "ValDt/Dt", "ValDt/DtTm")),
      amountCents: outgoing ? -Math.abs(cents) : Math.abs(cents),
      // Kreditkarten der DKB und Verrechnungskonten von comdirect nennen keinen Namen. Der Verwendungszweck sagt dann mehr als „Umsatz“.
      counterparty: cleanText(detail && textAt(detail, `RltdPties/${side}/Nm`, `RltdPties/${side}/Pty/Nm`)) ?? purpose?.slice(0, MAX_NAME_LENGTH) ?? info ?? "",
      counterpartyIban: detail && textAt(detail, `RltdPties/${side}Acct/Id/IBAN`),
      purpose: purpose ?? info,
    },
  ];
}

// --- MT940 -----------------------------------------------------------------------

const isoDate = (yymmdd: string) => `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
const amountOf = (text: string) => toCents(Number(text.replace(",", ".")));

/** Felder beginnen mit `:Nummer:` am Zeilenanfang, lange Texte laufen auf den nächsten Zeilen weiter. */
function* mtFields(text: string): Generator<[tag: string, value: string]> {
  for (const [, tag, value] of text.replace(/\r\n?/g, "\n").matchAll(/^:(\d{2}[A-Z]?):([\s\S]*?)(?=\n:\d{2}[A-Z]?:|\n-(?:\n|$)|$(?![\s\S]))/gm)) yield [tag, value];
}

/** Buchungstag ohne Jahr: Er liegt nah an der Wertstellung, über den Jahreswechsel im Nachbarjahr. */
function bookingDay(valueDate: string, monthDay: string | undefined): string {
  if (!monthDay) return valueDate;
  const year = Number(valueDate.slice(0, 4));
  const at = (y: number) => `${y}-${monthDay.slice(0, 2)}-${monthDay.slice(2, 4)}`;
  const distance = (iso: string) => Math.abs(Date.parse(iso) - Date.parse(valueDate));
  return [at(year - 1), at(year), at(year + 1)].reduce((best, next) => (distance(next) < distance(best) || Number.isNaN(distance(best)) ? next : best));
}

/** Aus „EREF+… MREF+… SVWZ+Miete“ den Text, den jemand geschrieben hat. */
function sepaPurpose(text: string): string | null {
  const written = /SVWZ\+([\s\S]*?)(?=(?:EREF|KREF|MREF|CRED|DEBT|COAM|OAMT|ABWA|ABWE|IBAN|BIC)\+|$)/.exec(text)?.[1];
  return cleanText(written ?? (/^(?:EREF|KREF|MREF|CRED)\+/.test(text) ? null : text));
}

export function parseMt940(text: string): SyncCashTransaction[] {
  const rows: SyncCashTransaction[] = [];
  let currency = "EUR";
  let open: SyncCashTransaction | null = null;
  for (const [tag, value] of mtFields(text)) {
    if (tag === "60F" || tag === "60M") currency = value.slice(7, 10);
    if (tag === "61") {
      open = null;
      const match = /^(\d{6})(\d{4})?(R?[CD])[A-Z]?(\d+,\d*)/.exec(value);
      if (!match || currency !== "EUR") continue;
      const valueDate = firstValidDate(isoDate(match[1]));
      const date = valueDate && firstValidDate(bookingDay(valueDate, match[2]), valueDate);
      if (!date) continue;
      // Storno (R) dreht die Richtung um.
      const outgoing = match[3] === "D" || match[3] === "RC";
      open = { syncId: null, bookingDate: date, valueDate, amountCents: (outgoing ? -1 : 1) * amountOf(match[4]), counterparty: "", counterpartyIban: null, purpose: null };
      if (open.amountCents !== 0) rows.push(open);
    }
    if (tag === "86" && open) {
      const flat = value.replace(/\n/g, "");
      const parts = new Map([...flat.slice(3).matchAll(/\?(\d{2})([^?]*)/g)].map((m) => [m[1], m[2]]));
      const collect = (from: number, to: number) => [...parts].filter(([key]) => Number(key) >= from && Number(key) <= to).map(([, part]) => part);
      const kind = cleanText(parts.get("00"));
      const account = parts.get("31")?.replace(/\s/g, "") ?? "";
      open.purpose = parts.size === 0 ? cleanText(value) : (sepaPurpose([...collect(20, 29), ...collect(60, 63)].join("")) ?? kind);
      open.counterparty = cleanText([...collect(32, 33)].join("")) ?? kind ?? open.purpose ?? "";
      open.counterpartyIban = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(account) ? account : null;
      open = null;
    }
  }
  return rows;
}

// --- MT535 (Depotbestand) ---------------------------------------------------------

const MT_LINE_LENGTH = 35;
const decimal = (text: string | undefined) => (text ? Number(text.replace(",", ".")) : Number.NaN);

export function parseMt535(text: string): SyncDepotPosition[] {
  const blocks = text.replace(/\r\n?/g, "\n").split(/^:16R:FIN$/m).slice(1).map((block) => block.split(/^:16S:FIN$/m)[0]);
  return blocks.flatMap((block): SyncDepotPosition[] => {
    const security = /^:35B:ISIN ([A-Z]{2}[A-Z0-9]{9}\d)\n([\s\S]*?)(?=\n:\d{2}[A-Z]:|\n?$(?![\s\S]))/m.exec(block);
    const shares = decimal(/^:93B::AGGR\/\/UNIT\/(\d+,?\d*)/m.exec(block)?.[1]);
    if (!security || !(shares > 0)) return [];
    const price = /^:90B::MRKT\/\/ACTU\/([A-Z]{3})(\d+,?\d*)/m.exec(block);
    const value = /^:19A::HOLD\/\/N?([A-Z]{3})(\d+,?\d*)/m.exec(block);
    const bought = /^:70E::HOLD\/\/[^:]*?\n2(\d+,?\d*)\+([A-Z]{3})/m.exec(block);
    const day = /^:98[AC]::PRIC\/\/(\d{4})(\d{2})(\d{2})/m.exec(block);
    // Anleihen notieren in Prozent, dann hilft nur der Kurswert.
    const unitPrice = price?.[1] === "EUR" ? decimal(price[2]) : value?.[1] === "EUR" ? decimal(value[2]) / shares : Number.NaN;
    const lines = security[2].split("\n").filter((line) => !/^\/[A-Z]{2}\//.test(line));
    // Eine volle Zeile bricht mitten im Wort um: „NAMENS-ANTE“, „ILE A ACC.“
    const name = lines.reduce((text, line, i) => text + (i > 0 && lines[i - 1].length < MT_LINE_LENGTH ? " " : "") + line, "");
    return [
      {
        isin: security[1],
        name: cleanText(name) ?? security[1],
        shares,
        purchasePriceCents: bought?.[2] === "EUR" ? toUnitPriceCents(decimal(bought[1])) : null,
        priceCents: Number.isFinite(unitPrice) ? toUnitPriceCents(unitPrice) : null,
        priceDate: day ? firstValidDate(`${day[1]}-${day[2]}-${day[3]}`) : null,
        currency: "EUR",
      },
    ];
  });
}
