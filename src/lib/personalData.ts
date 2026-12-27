const PERSONAL = [
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/, // IBAN, auch in Vierergruppen
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i,
  /\d{8,}/, // Konto-, Karten- und Kundennummern
];

/** Warnt vor dem Veröffentlichen, wenn ein Text nach Kontodaten aussieht. */
export const looksPersonal = (text: string) => PERSONAL.some((pattern) => pattern.test(text));

/**
 * Der Text eines unerwarteten Fehlers, oder nur seine Art, wenn Daten darin stehen könnten. Ein Name fällt nicht
 * auf, deshalb verschwindet dann der ganze Text. `JSON.parse` zitiert immer ein Stück der gelesenen Antwort.
 */
export function safeErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (error instanceof SyntaxError) return error.name;
  return looksPersonal(text) ? (error instanceof Error ? error.name : "Error") : text;
}

/**
 * Was von der Fehlerantwort einer Bank gezeigt und gespeichert wird: Statuscode und Fehlerkennung. Freitext fällt weg,
 * darin stehen bei manchen Banken Name, IBAN oder Kontonummer.
 */
export function bankErrorDetail(status: string, ...codes: unknown[]): string {
  const known = codes.filter((c): c is string => typeof c === "string" && /^[A-Za-z0-9][\w.-]{0,59}$/.test(c) && !looksPersonal(c));
  return [status, ...known].join(" ");
}
