import { isBroker } from "@/lib/ownTransfers";
import { normalizeCounterparty } from "@/lib/stringNormalization";

/** Was der Verwendungszweck über die Kategorie verrät, wenn der Empfänger unbekannt ist. Reine Logik ohne Datenbank. */

export interface KeywordTx {
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
}

const SALARY =
  /\b(lohn|gehalt|lohn[- ]?(?:und )?gehalt\w*|gehalts?(zahlung|abrechnung|ueberweisung)|lohn(zahlung|abrechnung|ueberweisung)|bezuege|dienstbezuege|besoldung|arbeitsentgelt|monatslohn|monatsgehalt|ausbildungsverguetung|weihnachtsgeld|urlaubsgeld|verdienstabrechnung|entgeltabrechnung|salary|payroll|wages)\b/;

const CAPITAL_INCOME =
  /\b((haben|guthaben|spar|tagesgeld|festgeld|anlage|stueck)?zins(en|gutschrift|ertrag|ertraege|zahlung)?|(bar)?dividenden?(gutschrift|zahlung|ertrag)?|dividends?|ausschuettung|ertraegnis(gutschrift|se)?|ertragsgutschrift|kapitalertrae?ge?|kupon(zahlung)?|coupon|interest)\b/;

/** Steuern auf Erträge mindern die Erträge und gehören deshalb dazu. */
const CAPITAL_TAX = /\b(kapitalertrags?steuer\w*|abgeltungs?steuer\w*|vorabpauschale\w*|quellensteuer\w*)\b/;

const textOf = (tx: KeywordTx) => `${normalizeCounterparty(tx.purpose)} ${normalizeCounterparty(tx.counterparty)}`;

export const isSalary = (tx: KeywordTx): boolean => tx.amount_cents > 0 && SALARY.test(textOf(tx));

/** Zinsen und Dividenden auf Konten, die nicht zu einem Depot gehören */
export const isCapitalIncome = (tx: KeywordTx): boolean => (tx.amount_cents > 0 && CAPITAL_INCOME.test(textOf(tx))) || CAPITAL_TAX.test(textOf(tx));

type Direction = "in" | "out" | "both";

/** Die erste passende Zeile gilt, deshalb steht Genaueres vor Allgemeinem. */
const PURPOSES: [category: string, direction: Direction, words: RegExp][] = [
  ["kinder.taschengeld_unterhalt", "out", /\b(taschengeld\w*|kindesunterhalt|unterhalt(szahlung)?)\b/],
  ["einnahmen.unterhalt", "in", /\b(kindesunterhalt|unterhalt(szahlung|svorschuss)?)\b/],
  ["kinder.kinderbetreuung_gruppen", "out", /\b(kita|kita[- ]?(beitrag|gebuehr|platz|essen)\w*|kindergarten\w*|kindertages\w*|elternbeitrag\w*|tagesmutter|hortbeitrag\w*|schulgeld|schulessen|mittagsverpflegung|klassenfahrt)\b/],

  ["mobilitaet.kfz_versicherung", "both", /\b((kfz|auto|kraftfahrt|kraftfahrzeug|motorrad|roller|moped)[- ]?(haftpflicht)?[- ]?vers(icherung\w*)?|kfz[- ]?haftpflicht\w*|vollkasko\w*|teilkasko\w*)\b/],
  ["versicherung.tierversicherung", "both", /\b(tier|hunde|katzen|pferde)(kranken|halter|op)?[- ]?(versicherung|haftpflicht)\w*\b/],
  ["versicherung.rechtsschutzversicherung", "both", /\brechtsschutz\w*\b/],
  ["versicherung.haftpflichtversicherung", "both", /\b(privat)?haftpflicht\w*\b/],
  ["versicherung.hausratversicherung", "both", /\bhausrat\w*\b/],
  ["versicherung.wohngebaeudeversicherung", "both", /\b((wohn)?gebaeudevers\w*|elementar(schaden)?vers\w*)\b/],
  ["versicherung.berufsunfaehigkeitsversicherung", "both", /\b(berufsunfaehigkeit\w*|bu[- ]?(versicherung|schutz))\b/],
  ["versicherung.unfallversicherung", "both", /\bunfallvers\w*\b/],
  ["versicherung.risiko_lebensversicherung", "both", /\brisiko-?leben\w*\b/],
  ["versicherung.kranken_zusatzversicherung", "both", /\b((zahn|kranken|krankenhaus)[- ]?zusatz\w*|zusatzversicherung)\b/],
  ["versicherung.reiseversicherung", "both", /\b((auslands)?reise(kranken|ruecktritts?|schutz)?|auslandskranken)vers\w*\b/],
  ["versicherung.pflegeversicherung", "both", /\bpflege(vers\w*|zusatz\w*|tagegeld)\b/],
  ["versicherung.krankenversicherung", "both", /\bkranken(vers\w*|kassenbeitrag\w*)\b/],

  ["wohnen.immobilienkredit", "out", /\b(baufinanzierung\w*|immobilien(kredit|darlehen|finanzierung)\w*|hypothek\w*|(haus|bau|annuitaeten)darlehen\w*)\b/],
  ["mobilitaet.kfz_kredit_leasing_kauf", "out", /\b((auto|kfz)[- ]?(kredit|finanzierung|leasing)\w*|leasingrate\w*)\b/],
  ["bank_kredit.kredittilgung_zinsen", "out", /\b((soll|dispo|ueberziehungs)zins\w*|darlehens?(rate|tilgung|zinsen)?|kreditrate\w*|ratenkredit\w*|kredittilgung|tilgungsrate|annuitaet\w*)\b/],
  ["bank_kredit.kreditkartenabrechnung", "out", /\b(kreditkarten?[- ]?(abrechnung|zahlung|rechnung|umsaetze)|(visa|mastercard)[- ]?abrechnung)\b/],

  ["einnahmen.mieteinnahmen", "in", /\b(miete|kaltmiete|warmmiete|mietzahlung|garagenmiete|stellplatzmiete|pacht)\b/],
  ["wohnen.miete_wohngeld", "out", /\b(miete|kaltmiete|warmmiete|mietzahlung|wohnungsmiete|mietzins|garagenmiete|stellplatzmiete)\b/],
  ["wohnen.wohnnebenkosten", "both", /\b(nebenkosten\w*|hausgeld\w*|betriebskosten\w*|grundsteuer\w*|grundbesitzabgaben|(abfall|muell)gebuehr\w*|abwasser\w*|trinkwasser\w*|wasser(geld|abschlag|gebuehr\w*)|strassenreinigung\w*)\b/],
  ["wohnen.strom", "both", /\b(strom|oekostrom|strom(abschlag|rechnung|lieferung|vertrag|kosten|verbrauch)\w*)\b/],
  ["wohnen.gas", "both", /\b(gas|erdgas\w*|gas(abschlag|rechnung|lieferung|vertrag|kosten)\w*|fernwaerme\w*|heizkosten\w*|heizoel\w*)\b/],
  ["lebenshaltung.festnetz_internet", "both", /\b(dsl|glasfaser\w*|internet(anschluss|vertrag|rechnung)\w*|festnetz\w*)\b/],
  ["lebenshaltung.handy", "both", /\b(mobilfunk\w*|handy(vertrag|rechnung|tarif)\w*|prepaid\w*)\b/],
  ["shopping_unterhaltung.tv_video_musik", "out", /\brundfunk(beitrag|gebuehr)\w*\b/],

  ["einnahmen.rente_pension", "in", /\b(rente|rentenzahlung|(alters|witwen|waisen|betriebs|erwerbsminderungs)rente|pension|pensionszahlung|versorgungsbezuege|ruhegehalt)\b/],
  ["einnahmen.staatliche_leistung_foerderung", "in", /\b(kindergeld\w*|elterngeld\w*|arbeitslosengeld\w*|buergergeld\w*|bafoeg\w*|wohngeld\w*|kurzarbeitergeld|krankengeld\w*|mutterschaftsgeld|steuererstattung\w*|einkommensteuer\w*)\b/],

  ["mobilitaet.kfz_sonstige", "out", /\b(kfz-?steuer\w*|kraftfahrzeugsteuer\w*|park(gebuehr|schein|ticket|haus)\w*|parken|hauptuntersuchung|reifenwechsel|fuehrerschein|vignette)\b/],
  ["mobilitaet.tanken", "out", /\b(tanken|tankstelle\w*|ladevorgang\w*|ladesaeule\w*|ladestrom)\b/],
  ["mobilitaet.taxi_oepnv_sharing", "out", /\b(deutschland-?ticket|monatskarte|jobticket|bahncard\w*|fahrkarte\w*|taxifahrt)\b/],
  ["gesundheit_wellness.arztbesuch_krankenhaus", "out", /\b(zahnarzt\w*|arztrechnung\w*|privatliquidation|behandlungskosten|physiotherapie|psychotherapie|heilpraktiker\w*)\b/],
  ["freizeit_hobbies_soziales.kirche_spende", "out", /\b(spende\w*|kirchgeld|patenschaft\w*)\b/],
  ["freizeit_hobbies_soziales.sport_fitness", "out", /\b(fitness(studio|beitrag)\w*|vereinsbeitrag\w*|sportverein\w*|yogakurs)\b/],
  ["freizeit_hobbies_soziales.restaurant_cafe_bar", "out", /\b(restaurant\w*|abendessen|mittagessen|brunch|pizza|doener|sushi)\b/],
  ["lebenshaltung.lebensmittel_getraenke", "out", /\b(lebensmittel\w*|wocheneinkauf)\b/],
  ["reisen.hotel_unterkunft", "out", /\b(ferienwohnung\w*|ferienhaus\w*|hotel(uebernachtung|rechnung|buchung)\w*)\b/],
  ["reisen.transport", "out", /\bflug(ticket|buchung)\w*\b/],
];

/** Hier steht das Wort je nach Bank auch dort, wo sonst der Empfänger steht. */
const ANYWHERE: typeof PURPOSES = [
  ["einnahmen.bareinzahlung", "in", /\b(bar(geld)?einzahlung\w*|cash deposit)\b/],
  ["bank_kredit.barauszahlung", "out", /\b(bar(geld)?(auszahlung|abhebung)\w*|geldautomat\w*|cash withdrawal|atm)\b/],
  [
    "bank_kredit.bankgebuehren",
    "out",
    /\b(konto(fuehrung|gebuehr)\w*|depot(gebuehr|entgelt|fuehrung)\w*|order(gebuehr|entgelt|provision)\w*|(handels|transaktions|kreditkarten|karten)gebuehr\w*|kartenentgelt\w*|auslandseinsatz\w*|entgeltabschluss|kontoabschluss|rechnungsabschluss|account fee|custody fee)\b/,
  ],
  ["einnahmen.staatliche_leistung_foerderung", "in", /\b(finanzamt|finanzkasse)\b/],
];

const BROKER_FEE = /\b(\w*gebuehr\w*|\w*entgelt\w*|\w*provision\w*|fees?)\b/;

/** `template_key` der Kategorie, auf die ein Wort in der Buchung eindeutig hinweist */
export function keywordCategory(tx: KeywordTx): string | null {
  const purpose = normalizeCounterparty(tx.purpose);
  const text = textOf(tx);
  const direction = tx.amount_cents > 0 ? "in" : "out";
  const find = (rules: typeof PURPOSES, where: string) => rules.find(([, wanted, words]) => (wanted === "both" || wanted === direction) && words.test(where))?.[0];
  if (direction === "out" && isBroker(tx.counterparty) && BROKER_FEE.test(text)) return "bank_kredit.bankgebuehren";
  return find(PURPOSES, purpose) ?? find(ANYWHERE, text) ?? null;
}
