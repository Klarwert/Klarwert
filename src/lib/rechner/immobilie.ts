import { EQUITY_FUND, SPECULATION_EXEMPTION_CENTS, SPECULATION_YEARS, type Depreciation } from "./immobilieWerte";

/**
 * Immobilie gegen Geldanlage, einmal zum Selbstbewohnen und einmal vermietet.
 *
 * Beide Seiten geben jeden Monat gleich viel aus: Wer günstiger wohnt oder investiert, legt den
 * Unterschied in denselben ETF. Nur so ist der Vergleich fair. Gerechnet wird monatlich in Cent ohne
 * Zwischenrundung, verglichen wird das Vermögen nach Verkauf, Restschuld und Steuern.
 */

export interface InvestmentAssumptions {
  /** Rendite des ETF pro Jahr vor Kosten */
  annualReturn: number;
  ter: number;
  capitalTax: number;
  /** Sparer-Pauschbetrag */
  allowanceCents: number;
}

export interface LoanTerms {
  rate: number;
  repayment: number;
  /** Zinsbindung in Jahren, danach gilt `followUpRate` */
  fixedYears: number;
  followUpRate: number;
  /** Sondertilgung pro Jahr */
  specialCents: number;
}

interface PropertyBase extends InvestmentAssumptions, LoanTerms {
  priceCents: number;
  /** Grunderwerbsteuer, Notar, Grundbuch und Makler zusammen */
  sideCosts: number;
  equityCents: number;
  years: number;
  /** Kaltmiete pro Monat */
  rentCents: number;
  rentGrowth: number;
  costGrowth: number;
  priceGrowth: number;
  /** Kosten beim Verkauf, Anteil am Preis */
  sellingCosts: number;
}

interface LoanMonth {
  interest: number;
  payment: number;
  special: number;
  balance: number;
}

function loanSchedule(amount: number, terms: LoanTerms, years: number): LoanMonth[] {
  let balance = Math.max(0, amount);
  let rate = (balance * (terms.rate + terms.repayment)) / 12;
  const months: LoanMonth[] = [];
  for (let month = 1; month <= years * 12; month += 1) {
    const yearly = month <= terms.fixedYears * 12 ? terms.rate : terms.followUpRate;
    // Nach der Zinsbindung bleibt die Rate gleich, tilgt aber mindestens ein Prozent im Jahr.
    if (month === terms.fixedYears * 12 + 1 && balance > 0) rate = Math.max(rate, (balance * (yearly + 0.01)) / 12);
    const interest = (balance * yearly) / 12;
    const payment = Math.min(rate, balance + interest);
    balance += interest - payment;
    const special = month % 12 === 0 ? Math.min(terms.specialCents, balance) : 0;
    balance -= special;
    if (balance < 0.5) balance = 0;
    months.push({ interest, payment, special, balance });
  }
  return months;
}

/** Thesaurierender Aktien-ETF mit jährlicher Vorabpauschale und Durchschnittskosten. */
class Depot {
  value: number;
  private readonly monthly: number;
  private cost: number;
  /** Schon versteuerte Vorabpauschalen mindern den Gewinn beim Verkauf. */
  private taxedInAdvance = 0;
  private usedAllowance = 0;
  private pending = 0;

  constructor(start: number, private readonly a: InvestmentAssumptions) {
    this.value = start;
    this.cost = start;
    this.monthly = (1 + a.annualReturn - a.ter) ** (1 / 12) - 1;
  }

  /** Zwölf Einzahlungen, jeweils zum Monatsende. */
  addYear(contributions: number[]): void {
    const before = this.value;
    let base = before * 0.7 * EQUITY_FUND.baseRate;
    contributions.forEach((c, i) => {
      this.value = this.value * (1 + this.monthly) + c;
      this.cost += c;
      base += (c * 0.7 * EQUITY_FUND.baseRate * (12 - i)) / 12;
    });
    const growth = this.value - before - contributions.reduce((sum, c) => sum + c, 0);
    this.pending = Math.max(0, Math.min(base, growth));
  }

  /** Was nach einem vollständigen Verkauf am Jahresende übrig bleibt. */
  netValue(): number {
    const gain = this.value - this.cost - this.taxedInAdvance;
    const taxable = Math.max(0, gain * (1 - EQUITY_FUND.exemption) - (this.a.allowanceCents - this.usedAllowance));
    return this.value - taxable * this.a.capitalTax;
  }

  /** Jahreswechsel: Die Steuer auf die Vorabpauschale geht vom Depot ab. */
  startNextYear(): void {
    const taxable = this.pending * (1 - EQUITY_FUND.exemption);
    this.usedAllowance = Math.min(this.a.allowanceCents, taxable);
    const tax = (taxable - this.usedAllowance) * this.a.capitalTax;
    this.taxedInAdvance += this.pending;
    if (this.value <= 0 || tax <= 0) return;
    const share = 1 - tax / this.value;
    this.cost *= share;
    this.taxedInAdvance *= share;
    this.value -= tax;
  }
}

/** Erstes Jahr, ab dem die Immobilie bis zum Schluss vorn bleibt. */
function breakEven(rows: { year: number; property: number; investment: number }[]): number | null {
  let year: number | null = null;
  for (let i = rows.length - 1; i >= 0 && rows[i].property >= rows[i].investment; i -= 1) year = rows[i].year;
  return year;
}

export interface ComparisonYear {
  year: number;
  propertyValue: number;
  balance: number;
  /** Nettovermögen mit Immobilie */
  property: number;
  /** Nettovermögen mit Geldanlage */
  investment: number;
}

/** Vermögen am Tag des Kaufs. Nebenkosten und spätere Verkaufskosten sind sofort verloren. */
export interface StartValues {
  property: number;
  investment: number;
}

const startValues = (p: PropertyBase, loan: number): StartValues => ({ property: p.priceCents * (1 - p.sellingCosts) - loan, investment: p.equityCents });

// --- Selbst bewohnen: kaufen oder mieten ------------------------------------------------------

export interface HomeInput extends PropertyBase {
  renovationCents: number;
  /** Instandhaltung pro Jahr, Anteil am Kaufpreis */
  maintenance: number;
  /** Nicht umlegbare Nebenkosten pro Monat, z. B. Hausverwaltung */
  adminMonthlyCents: number;
}

export interface HomeResult {
  loan: number;
  start: StartValues;
  /** Kaufpreis geteilt durch Jahresmiete */
  priceToRent: number;
  firstMonth: { payment: number; maintenance: number; admin: number; rent: number; difference: number };
  rows: ComparisonYear[];
  buyerDepot: number;
  renterDepot: number;
  sellingCosts: number;
  advantage: number;
  breakEvenYear: number | null;
}

export function compareHome(p: HomeInput): HomeResult {
  const loan = p.priceCents * (1 + p.sideCosts) + p.renovationCents - p.equityCents;
  const months = loanSchedule(loan, p, p.years);
  // Reicht das Eigenkapital für mehr als den Kauf, legt auch der Käufer den Rest an.
  const renter = new Depot(p.equityCents, p);
  const buyer = new Depot(Math.max(0, -loan), p);
  const rows: ComparisonYear[] = [];
  let firstMonth = { payment: 0, maintenance: 0, admin: 0, rent: 0, difference: 0 };

  for (let year = 1; year <= p.years; year += 1) {
    const rent = p.rentCents * (1 + p.rentGrowth) ** (year - 1);
    const maintenance = ((p.priceCents * p.maintenance) / 12) * (1 + p.costGrowth) ** (year - 1);
    const admin = p.adminMonthlyCents * (1 + p.costGrowth) ** (year - 1);
    const differences = months.slice((year - 1) * 12, year * 12).map((m) => m.payment + m.special + maintenance + admin - rent);
    if (year === 1) firstMonth = { payment: months[0].payment, maintenance, admin, rent, difference: differences[0] };
    renter.addYear(differences.map((d) => Math.max(d, 0)));
    buyer.addYear(differences.map((d) => Math.max(-d, 0)));
    const propertyValue = p.priceCents * (1 + p.priceGrowth) ** year;
    const { balance } = months[year * 12 - 1];
    rows.push({ year, propertyValue, balance, property: propertyValue * (1 - p.sellingCosts) - balance + buyer.netValue(), investment: renter.netValue() });
    if (year < p.years) {
      renter.startNextYear();
      buyer.startNextYear();
    }
  }
  const last = rows[rows.length - 1];
  return {
    loan: Math.max(0, loan),
    start: startValues(p, loan),
    priceToRent: p.rentCents > 0 ? p.priceCents / (12 * p.rentCents) : Infinity,
    firstMonth,
    rows,
    buyerDepot: buyer.value,
    renterDepot: renter.value,
    sellingCosts: last.propertyValue * p.sellingCosts,
    advantage: last.property - last.investment,
    breakEvenYear: breakEven(rows),
  };
}

// --- Vermieten oder ETF -------------------------------------------------------------------------

export interface RentalInput extends PropertyBase {
  /** Mietausfall, Anteil an der Jahresmiete */
  vacancy: number;
  /** Verwaltung pro Jahr, nicht umlegbar */
  adminCents: number;
  /** Instandhaltung pro Jahr */
  maintenanceCents: number;
  /** Anteil des Gebäudes am Kaufpreis, nur er wird abgeschrieben */
  buildingShare: number;
  depreciation: Depreciation;
  /** Persönlicher Grenzsteuersatz */
  incomeTax: number;
}

export interface RentalYear extends ComparisonYear {
  rent: number;
  costs: number;
  interest: number;
  depreciation: number;
  /** Negativ bedeutet Erstattung */
  tax: number;
  /** Was nach Rate und Steuer übrig bleibt, negativ heißt zuzahlen */
  cashflow: number;
  speculationTax: number;
}

export interface RentalResult {
  loan: number;
  start: StartValues;
  priceToRent: number;
  grossYield: number;
  /** Miete nach Kosten im Verhältnis zum Kaufpreis samt Nebenkosten */
  netYield: number;
  monthlyPayment: number;
  rows: RentalYear[];
  advantage: number;
  breakEvenYear: number | null;
  /** Rendite pro Jahr auf das eingesetzte Eigenkapital */
  equityReturn: number | null;
  /** Was insgesamt in den ETF geflossen ist */
  paidIn: number;
}

/** Nutzungsdauer bei drei Prozent Abschreibung */
const USEFUL_LIFE = 100 / 3;

function depreciationSchedule(base: number, kind: Depreciation, years: number): number[] {
  let rest = base;
  let fixed: number | null = null;
  return Array.from({ length: years }, (_, i) => {
    let amount: number;
    if (kind === "degressive5") {
      const left = rest / (USEFUL_LIFE - i);
      // Wechsel zur linearen Abschreibung, sobald sie mehr bringt.
      if (fixed === null && left > rest * 0.05) fixed = left;
      amount = fixed ?? rest * 0.05;
    } else {
      amount = (base * Number(kind.slice("linear".length))) / 100;
    }
    amount = Math.max(0, Math.min(amount, rest));
    rest -= amount;
    return amount;
  });
}

function internalRate(flows: number[]): number | null {
  const value = (rate: number) => flows.reduce((sum, flow, i) => sum + flow / (1 + rate) ** i, 0);
  let [low, high] = [-0.99, 1];
  if (value(low) * value(high) > 0) return null;
  for (let i = 0; i < 100; i += 1) {
    const middle = (low + high) / 2;
    if (value(low) * value(middle) <= 0) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}

export function compareRental(p: RentalInput): RentalResult {
  const total = p.priceCents * (1 + p.sideCosts);
  const loan = total - p.equityCents;
  const months = loanSchedule(loan, p, p.years);
  const depreciation = depreciationSchedule(total * p.buildingShare, p.depreciation, p.years);
  const etf = new Depot(p.equityCents, p);
  // Überschüsse der Immobilie landen ebenfalls im ETF.
  const surplus = new Depot(Math.max(0, -loan), p);
  const rows: RentalYear[] = [];
  const flows = [-p.equityCents];
  let equityReturn: number | null = null;
  let depreciated = 0;

  for (let year = 1; year <= p.years; year += 1) {
    const payments = months.slice((year - 1) * 12, year * 12);
    const interest = payments.reduce((sum, m) => sum + m.interest, 0);
    const paid = payments.reduce((sum, m) => sum + m.payment + m.special, 0);
    const { balance } = payments[11];
    const rent = 12 * p.rentCents * (1 + p.rentGrowth) ** (year - 1) * (1 - p.vacancy);
    const costs = (p.adminCents + p.maintenanceCents) * (1 + p.costGrowth) ** (year - 1);
    depreciated += depreciation[year - 1];
    const tax = (rent - costs - interest - depreciation[year - 1]) * p.incomeTax;
    const cashflow = rent - costs - paid - tax;
    etf.addYear(Array<number>(12).fill(Math.max(-cashflow, 0) / 12));
    surplus.addYear(Array<number>(12).fill(Math.max(cashflow, 0) / 12));

    const propertyValue = p.priceCents * (1 + p.priceGrowth) ** year;
    const sale = propertyValue * (1 - p.sellingCosts);
    const gain = sale - (total - depreciated);
    const speculationTax = year < SPECULATION_YEARS && gain >= SPECULATION_EXEMPTION_CENTS ? gain * p.incomeTax : 0;
    const proceeds = sale - balance - speculationTax;
    rows.push({
      year, propertyValue, balance, rent, costs, interest, depreciation: depreciation[year - 1], tax, cashflow, speculationTax,
      property: proceeds + surplus.netValue(),
      investment: etf.netValue(),
    });
    if (year === p.years) equityReturn = p.equityCents > 0 ? internalRate([...flows, cashflow + proceeds]) : null;
    flows.push(cashflow);
    if (year < p.years) {
      etf.startNextYear();
      surplus.startNextYear();
    }
  }
  const last = rows[rows.length - 1];
  return {
    loan: Math.max(0, loan),
    start: startValues(p, loan),
    priceToRent: p.rentCents > 0 ? p.priceCents / (12 * p.rentCents) : Infinity,
    grossYield: (12 * p.rentCents) / p.priceCents,
    netYield: (12 * p.rentCents * (1 - p.vacancy) - p.adminCents - p.maintenanceCents) / total,
    monthlyPayment: months[0].payment,
    rows,
    advantage: last.property - last.investment,
    breakEvenYear: breakEven(rows),
    equityReturn,
    paidIn: p.equityCents + rows.reduce((sum, row) => sum + Math.max(-row.cashflow, 0), 0),
  };
}

/** Wert einer Annahme, bei dem beide Wege gleich gut sind. Null, wenn es ihn im Bereich nicht gibt. */
export function tippingPoint<T>(compare: (input: T) => { advantage: number }, input: T, key: keyof T, low: number, high: number): number | null {
  const at = (value: number) => compare({ ...input, [key]: value }).advantage;
  const start = at(low);
  if (start * at(high) > 0) return null;
  for (let i = 0; i < 40; i += 1) {
    const middle = (low + high) / 2;
    if (start * at(middle) <= 0) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}
