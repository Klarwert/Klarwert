/** Stand des Kursabrufs für die Anzeige. Er läuft oft im Hintergrund, deshalb kann ihn jede Seite mitlesen. */
export interface QuoteProgress {
  /** Wertpapiere in diesem Abruf und wie viele davon fertig sind. `total` ist 0, wenn nichts läuft. */
  total: number;
  done: number;
  /** Der Anbieter bremst: So viele Wertpapiere fehlen noch, und ab dann geht es weiter (Zeitstempel). */
  open: number;
  resumeAt: number;
}

let progress: QuoteProgress = { total: 0, done: 0, open: 0, resumeAt: 0 };
const listeners = new Set<() => void>();

export const getQuoteProgress = (): QuoteProgress => progress;

export function setQuoteProgress(change: Partial<QuoteProgress>): void {
  progress = { ...progress, ...change };
  for (const listener of listeners) listener();
}

export function subscribeQuoteProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
