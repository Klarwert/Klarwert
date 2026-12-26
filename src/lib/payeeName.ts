/** Macht aus dem Rohtext der Bank einen lesbaren Namen. Die Buchung selbst bleibt unverändert. */

const TRANSFER = /^(?:outgoing|incoming|instant|sepa)?\s*(?:direct debit )?transfer (?:for|from|to) (.+?)(?: \(([A-Z]{2}\d{2}[A-Z0-9]{8,30})\))?$/i;

/** „Outgoing transfer for Max Mustermann (DE89…)“: Trade Republic nennt Name und IBAN nur in diesem Satz. */
export function splitTransferText(text: string | null | undefined): { name: string; iban: string | null } | null {
  const match = TRANSFER.exec(text?.trim() ?? "");
  return match ? { name: match[1].trim(), iban: match[2]?.toUpperCase() ?? null } : null;
}

const WEB_ADDRESS = /^www\.|\.(de|com|net|org|eu|at|ch|io|app|shop)$/i;

export function payeeName(raw: string): string {
  const name = (splitTransferText(raw)?.name ?? raw).replace(/\s*\.{2,}\s*$/, "").trim();
  // Kartenzahlungen kommen ohne Leerzeichen, mit dem Ort hinter dem Schrägstrich: „DM.Drogerie.Markt/Augsburg“
  if (/\s/.test(name)) return name || raw;
  const [shop, place] = name.split("/");
  if (WEB_ADDRESS.test(shop) || (place === undefined && (shop.match(/\./g)?.length ?? 0) < 2)) return shop || raw;
  return shop.replace(/\.+/g, " ").trim() || raw;
}
