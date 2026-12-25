/**
 * Steuersätze und übliche Werte für die Immobilienrechner, Stand Dezember 2026.
 * Ändert sich etwas, genügt eine Anpassung hier. Quellen: Grunderwerbsteuer der Länder,
 * §§ 7, 23 EStG (Abschreibung, Verkauf unter zehn Jahren), §§ 18 bis 20 InvStG (Vorabpauschale).
 */
export const VALUES_AS_OF = "2026-12";

export const TRANSFER_TAX = {
  BW: 0.05, BY: 0.035, BE: 0.06, BB: 0.065, HB: 0.055, HH: 0.055, HE: 0.06, MV: 0.06,
  NI: 0.05, NW: 0.065, RP: 0.05, SL: 0.065, SN: 0.055, ST: 0.05, SH: 0.065, TH: 0.05,
} as const;
export type GermanState = keyof typeof TRANSFER_TAX;
export const STATES = Object.keys(TRANSFER_TAX) as GermanState[];
/** Solange kein Bundesland gewählt ist */
export const FALLBACK_TRANSFER_TAX = 0.055;

/** Übliche Kosten für Eigennutzer. Bei Wohnungen kommt die Hausverwaltung dazu. */
export const HOME_COSTS = {
  house: { maintenance: 0.012, adminMonthlyCents: 0 },
  flat: { maintenance: 0.01, adminMonthlyCents: 3_000 },
} as const;
export type HomeKind = keyof typeof HOME_COSTS;

export const EQUITY_FUND = {
  /** Teilfreistellung für Aktienfonds */
  exemption: 0.3,
  /** Basiszins für die Vorabpauschale 2026 */
  baseRate: 0.032,
} as const;

/** Verkauf vor Ablauf dieser Frist ist bei vermieteten Immobilien steuerpflichtig. */
export const SPECULATION_YEARS = 10;
export const SPECULATION_EXEMPTION_CENTS = 100_000;

export type Depreciation = "linear2" | "linear2.5" | "linear3" | "degressive5";

/** Abschreibung nach Baujahr. Die degressive gibt es nur für Neubauten und nur auf Wunsch. */
export function defaultDepreciation(yearBuilt: number): Depreciation {
  if (yearBuilt >= 2023) return "linear3";
  return yearBuilt >= 1925 ? "linear2" : "linear2.5";
}
