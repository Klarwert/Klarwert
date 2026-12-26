/** Länder und Regionen für Aktien. Länder stehen als ISO-Kürzel da, ihre Namen kennt das Betriebssystem. */

export const REGIONS = ["north_america", "europe", "asia_pacific", "emerging", "rest"] as const;
export type Region = (typeof REGIONS)[number];

/** Industrieländer nach der gängigen Einteilung von MSCI. Alles andere mit eigener Börse gilt als Schwellenland. */
const DEVELOPED: Record<Exclude<Region, "emerging" | "rest">, string> = {
  north_america: "US CA",
  europe: "DE FR GB CH NL ES IT SE DK FI NO BE AT IE PT LU LI IS MC MT CY GG JE IM GI FO",
  asia_pacific: "JP AU NZ HK SG",
};
const EMERGING =
  "CN TW IN KR BR MX CL CO PE AR ZA SA AE QA KW BH OM EG MA TR GR PL CZ HU RO BG HR SI SK EE LV LT RS UA RU KZ ID MY TH PH VN PK BD LK MO NG KE MU TN JO LB UY CR PA ZW BW GH CI SN KH GE";

const REGION_BY_COUNTRY = new Map<string, Region>([
  ...Object.entries(DEVELOPED).flatMap(([region, countries]) => countries.split(" ").map((c) => [c, region as Region] as const)),
  ...EMERGING.split(" ").map((c) => [c, "emerging"] as const),
]);

export const regionOf = (country: string): Region => REGION_BY_COUNTRY.get(country) ?? "rest";

/** Alle Länder, die sich von Hand zuordnen lassen. */
export const COUNTRIES = [...REGION_BY_COUNTRY.keys(), "IL"];

/**
 * Die ISIN beginnt mit dem Land, in dem ein Wertpapier registriert ist. Manche Firmen sind aus steuerlichen
 * oder rechtlichen Gründen woanders eingetragen, als sie zu Hause sind, und Hinterlegungsscheine tragen die
 * ISIN ihrer Bank. Für die bekannten steht hier das Land, in dem die Firma sitzt.
 */
const SEATS: Record<string, string> = {
  US: `IE00B4BNMY34 IE00BTN1Y115 IE00B8KQN827 IE00BK9ZQ967 IE00BY7QL619 IE00BLP1HW54 IE00BKVD2N49 IE00B4Q5ZN47 IE00BLS09M33 IE00BFRT3W74 IE00BFY8C754
       IE000S9YS762 IE00BDB6Q211 CH0044328745 CH0114405324 BMG0750C1082 BMG491BT1088 KYG982391099 NL0009434992 NL0009538784 PA1436583006 LR0008862868 BMG667211046`,
  CN: `KYG875721634 KYG017191142 KYG596691041 KYG9830T1067 KYG8208B1014 KYG6427A1022 KYG070341048 US01609W1027 US88032Q1094 US7223041028 US0567521085 US47215P1066
       US64110W1027 US62914V1061 US98422D1054 US50202M1027 US89677Q1076 KYG2163M1033 KYG4290A1013 KYG040111059 US0900401060 US98887Q1040`,
  TW: "US8740391003",
  IN: "US45104G1040 US40415F1012 US4567881085",
  KR: "US7960508882 US7960502018",
  SG: "KYG4124C1096 US81141R1005",
  BR: "US71654V4086 US71654V1017 US91912E1055 US4655621062 KYG6683N1034 US0594603039",
  AR: "US58733R1023",
  DK: "US6701002056",
  GB: "JE00B4T3BW64 US0463531089 US7802593050 US9047677045 JE00B8KF9B49 IE00BWT6H894",
  CH: "US66987V1098 US7711951043 NL0000226223",
  JP: "US8923313071 US8356993076",
  FR: "NL0000235190 NL0014559478",
  IT: "NL0011585146 LU2598331598 NL0015435975",
  NL: "NL0010273215 USN070592100",
  DE: "NL0012169213 NL0012044747 LU1673108939 LU0061462528",
  SE: "LU1778762911",
};
const SEAT_BY_ISIN = new Map(Object.entries(SEATS).flatMap(([country, isins]) => isins.split(/\s+/).map((isin) => [isin, country] as const)));

/** Reine Briefkasten-Adressen: Hier sagt die ISIN nichts darüber, wo die Firma arbeitet. */
export const OFFSHORE = new Set(["KY", "BM", "VG", "JE", "GG", "IM", "PA", "LR", "MH", "CW", "BS", "XS", "EU", "XX"]);

export const knownSeat = (isin: string): string | null => SEAT_BY_ISIN.get(isin) ?? null;

/** Land einer Aktie, null wenn die ISIN es nicht verrät. */
export function countryOfStock(isin: string): string | null {
  const seat = knownSeat(isin);
  if (seat) return seat;
  const prefix = /^([A-Z]{2})[A-Z0-9]{9}\d$/.exec(isin)?.[1];
  return prefix && !OFFSHORE.has(prefix) ? prefix : null;
}
