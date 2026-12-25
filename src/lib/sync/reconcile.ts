/**
 * Dublettenabgleich zwischen eingehenden Buchungen (Bank-Schnittstelle oder CSV) und dem Bestand.
 *
 * Warum nicht einfach die Buchungs-ID vergleichen? Dieselbe Buchung trägt in der CSV-Datei eine
 * andere Kennung als in der Schnittstelle, manche Banken vergeben Kennungen bei jedem Abruf neu, und
 * Kartenzahlungen tauchen teils Tage später mit leicht verschobenem Datum auf. Umgekehrt sind zwei
 * gleiche Beträge beim selben Bäcker an einem Tag zwei echte Buchungen und dürfen nicht
 * zusammenfallen.
 *
 * Deshalb wird jede Bestandsbuchung höchstens EINMAL vergeben (Eins-zu-eins-Zuordnung), in Stufen
 * von eindeutig nach unscharf. Reine Funktionen ohne Datenbankzugriff.
 */

export interface ReconcileIncoming {
  /** Kennung aus derselben Quelle wie `ReconcileExisting.sourceId`, falls vorhanden. */
  sourceId: string | null;
  bookingDate: string;
  valueDate: string | null;
  amountCents: number;
  counterparty: string;
  purpose: string | null;
}

export interface ReconcileExisting extends ReconcileIncoming {
  id: number;
}

export interface ReconcileResult {
  /** Index der eingehenden Buchung -> ID der Bestandsbuchung */
  matches: Map<number, number>;
  /** Indizes der eingehenden Buchungen ohne Gegenstück, also neue Buchungen */
  unmatched: number[];
}

/** Größter Datumsversatz, bei dem zwei Buchungen mit ähnlichem Text noch als dieselbe gelten. */
export const MAX_DATE_SHIFT_DAYS = 5;
/** Ohne Textähnlichkeit (Bank liefert z. B. nur "Kartenzahlung") zählt nur ein sehr naher Tag. */
export const MAX_DATE_SHIFT_WITHOUT_TEXT_DAYS = 1;
const MIN_TEXT_SIMILARITY = 0.5;

const DAY_MS = 86_400_000;

function dayNumber(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
}

function dateDistance(a: ReconcileIncoming, b: ReconcileIncoming): number {
  const datesA = [a.bookingDate, a.valueDate].filter((d): d is string => !!d).map(dayNumber);
  const datesB = [b.bookingDate, b.valueDate].filter((d): d is string => !!d).map(dayNumber);
  let best = Number.POSITIVE_INFINITY;
  for (const x of datesA) for (const y of datesB) best = Math.min(best, Math.abs(x - y));
  return best;
}

function words(row: ReconcileIncoming): Set<string> {
  const text = `${row.counterparty} ${row.purpose ?? ""}`
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ");
  return new Set(text.split(" ").filter((w) => w.length >= 3));
}

/** Anteil der Wörter des kürzeren Textes, die auch im längeren vorkommen (0 bis 1). */
export function textSimilarity(a: ReconcileIncoming, b: ReconcileIncoming): number {
  const wordsA = words(a);
  const wordsB = words(b);
  const [small, large] = wordsA.size <= wordsB.size ? [wordsA, wordsB] : [wordsB, wordsA];
  if (small.size === 0) return 0;
  let shared = 0;
  for (const w of small) if (large.has(w)) shared += 1;
  return shared / small.size;
}

interface Candidate {
  incoming: number;
  existing: number;
  distance: number;
  similarity: number;
}

export function reconcile(incoming: ReconcileIncoming[], existing: ReconcileExisting[]): ReconcileResult {
  const matches = new Map<number, number>();
  const usedExisting = new Set<number>();

  // Stufe 1: gleiche Kennung aus derselben Quelle.
  const bySourceId = new Map<string, number[]>();
  existing.forEach((row, index) => {
    if (!row.sourceId) return;
    const list = bySourceId.get(row.sourceId) ?? [];
    list.push(index);
    bySourceId.set(row.sourceId, list);
  });
  incoming.forEach((row, i) => {
    if (!row.sourceId) return;
    const index = bySourceId.get(row.sourceId)?.find((e) => !usedExisting.has(e));
    if (index === undefined) return;
    matches.set(i, existing[index].id);
    usedExisting.add(index);
  });

  // Eine Bestandsbuchung mit Kennung, die im abgefragten Zeitraum liegt und deren Kennung nicht
  // mehr vorkommt, hat von der Bank eine neue bekommen: hier zählt der Inhalt. Liegt sie außerhalb
  // des Zeitraums, ist eine Buchung mit anderer Kennung schlicht eine andere Buchung.
  const dates = incoming.map((r) => r.bookingDate).sort();
  const isDifferentBooking = (a: ReconcileIncoming, b: ReconcileExisting) =>
    a.sourceId !== null &&
    b.sourceId !== null &&
    (b.bookingDate < dates[0] || b.bookingDate > dates[dates.length - 1]);

  // Stufe 2: gleicher Betrag, nahes Datum. Alle Paare sammeln und die besten zuerst vergeben, damit
  // eine exakte Übereinstimmung nie von einer unscharfen verdrängt wird.
  const byAmount = new Map<number, number[]>();
  existing.forEach((row, index) => {
    if (usedExisting.has(index)) return;
    const list = byAmount.get(row.amountCents) ?? [];
    list.push(index);
    byAmount.set(row.amountCents, list);
  });

  const candidates: Candidate[] = [];
  incoming.forEach((row, i) => {
    if (matches.has(i)) return;
    for (const e of byAmount.get(row.amountCents) ?? []) {
      if (isDifferentBooking(row, existing[e])) continue;
      const distance = dateDistance(row, existing[e]);
      if (distance > MAX_DATE_SHIFT_DAYS) continue;
      const similarity = textSimilarity(row, existing[e]);
      if (similarity < MIN_TEXT_SIMILARITY && distance > MAX_DATE_SHIFT_WITHOUT_TEXT_DAYS) continue;
      candidates.push({ incoming: i, existing: e, distance, similarity });
    }
  });
  candidates.sort(
    (a, b) =>
      a.distance - b.distance ||
      b.similarity - a.similarity ||
      a.incoming - b.incoming ||
      a.existing - b.existing,
  );
  for (const c of candidates) {
    if (matches.has(c.incoming) || usedExisting.has(c.existing)) continue;
    matches.set(c.incoming, existing[c.existing].id);
    usedExisting.add(c.existing);
  }

  const unmatched: number[] = [];
  incoming.forEach((_, i) => {
    if (!matches.has(i)) unmatched.push(i);
  });
  return { matches, unmatched };
}
