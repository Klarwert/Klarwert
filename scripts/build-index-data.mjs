#!/usr/bin/env node
/**
 * Baut src/lib/portfolio/indexData.json: Wie verteilen sich die großen Aktienindizes auf Länder und Branchen?
 *
 *   SEC_CONTACT="Name mail@example.org" node scripts/build-index-data.mjs <Zwischenspeicher>
 *
 * Quelle sind die Pflichtmeldungen (Form N-PORT) amerikanischer Fonds auf dieselben Indizes bei der
 * Börsenaufsicht SEC. Die darf jeder weiterverwenden, anders als die Bestandslisten der Anbieter. Das Land steht in der
 * Meldung, siehe `countryOf`. Die Branche ergibt sich daraus, in welchem Branchenfonds eine Aktie liegt.
 *
 * Die SEC verlangt von Skripten eine Kontaktangabe und höchstens zehn Abfragen in der Sekunde. Die App selbst
 * ruft hier nie etwas ab. Neu bauen lohnt sich etwa zweimal im Jahr, vor einer Veröffentlichung.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { knownSeat, OFFSHORE } from "../src/lib/portfolio/countries.ts";

const OUT = fileURLToPath(new URL("../src/lib/portfolio/indexData.json", import.meta.url));
const contact = process.env.SEC_CONTACT;
const cache = process.argv[2];
if (!contact || !cache) {
  console.error('Aufruf: SEC_CONTACT="Name mail@example.org" node scripts/build-index-data.mjs <Zwischenspeicher>');
  process.exit(1);
}
mkdirSync(cache, { recursive: true });

/** Index in der App und der Fonds, der ihn in den USA abbildet */
const INDEX_FUNDS = {
  msci_world: "URTH",
  msci_acwi: "ACWI",
  ftse_global: "VT",
  msci_em: "EEM",
  msci_em_imi: "IEMG",
  ftse_em: "VWO",
  sp500: "IVV",
  nasdaq100: "QQQM",
  dow_jones: "DJIA",
  russell2000: "IWM",
  msci_europe: "IEUR",
  msci_emu: "EZU",
  euro_stoxx_50: "FEZ",
  dax: "EWG",
  japan: "EWJ",
  pacific: "EPP",
  china: "MCHI",
  india: "INDA",
};
/** Reihenfolge wie SECTORS in sectors.ts */
const SECTOR_FUNDS = {
  technology: ["VGT", "IXN"],
  financials: ["VFH", "IXG"],
  health: ["VHT", "IXJ"],
  industrials: ["VIS", "EXI"],
  consumer_cyclical: ["VCR", "RXI"],
  communication: ["VOX", "IXP"],
  consumer_defensive: ["VDC", "KXI"],
  energy: ["VDE", "IXC"],
  materials: ["VAW", "MXI", "PICK", "RING"],
  utilities: ["VPU", "JXI"],
  real_estate: ["VNQ", "REET"],
};
const SECTORS = Object.keys(SECTOR_FUNDS);

/** Große Firmen, vor allem aus Schwellenländern, die in keinem dieser Fonds liegen */
const KNOWN = {
  technology: `INE009A01021 INE467B01029 HK0992009065 INE860A01027 INE669C01036 KR7009150004 HK0000218211 US0420682058 INE262H01021 TW0003037008 CNE100001CY9 INE075A01022
    TW0003017000 TW0002345006 CNE1000041R8 CNE1000031P3 KYG5257K1076 TW0002382009 KYG8586D1097 DE0006452907 TW0002327004 INE214T01019 INE356A01018 CNE100005PT2 TW0002059003
    KR7006400006 KYG8062L1041 INE881D01027 CNE100002615 TW0006669005 CNE100000ML7 TW0003008009 TW0002360005 KYG2953R1149 KYG3902L1095 TW0002357001 TW0003443008 TW0002408002
    TH0528A10Z14 TW0002301009 NL0009805522 CNE100001T72`,
  financials: `INE296A01032 INE721A01047 HK2388011192 SG1J26887955 INE121A01024 INE918I01026 INE758E01017 INE982J01020 INE417T01026 INE118H01025 INE127D01025 INE134E01011 INE020B01018
    INE745G01043 INE414G01012 INE674K01013 INE118A01012 INE660A01013 INE498L01015 CNE100000593 ZAE000066304 ZAE000035861 KW0EQ0100085 JP3436120004 JP3305990008 KR7086790003
    CNE100002359 DE000TLX1005 BRITUBACNPR1`,
  health: `INE044A01036 KYG970081173 INE361B01024 KYG4818G1010 NZFAPE0001S2 INE437A01024 INE027H01010 INE685A01028 INE059A01026 INE089A01031 CNE100003F19 HK1093012172 INE326A01037
    INE406A01037 AU000000PME8 INE061F01013 KYG0146B1032 KYG8167W1380 KYG549581067 KYG3825B1059 KR7068270008 INE634S01028 INE540L01014 CH0334081137 INE010B01027 KYG8875G1029`,
  industrials: `INE018A01030 INE263A01024 INE646L01027 INE742F01042 SG1F60858221 INE066F01020 SG1U68934629 CNE100003662 CNE100006WS8 INE298A01020 SG1U76934819 BMG507361001 INE067A01029
    INE200A01026 NZAIAE0002S6 INE257A01026 DE000KBX1006 INE423A01024 KYG8187G1055 INE455K01017 SG1V61937297 INE040H01021 DE0006070006 KYG9897K1058 CNE1000004L9 INE07Y701011
    DE000HAG0005 HK0066009694 DE0008232125 AU0000364754 INE117A01022 JP3166000004 INE003A01024 HK0267001375 NL0000687663 JP3820000002 CNE1000002J7 INE1NPP01017 INE776C01039
    INE176B01034 DE0007010803 KR7028260008 INE226A01021 HK3808041546 INE377N01017 INE208A01029 INE1TAE01010 KYG4124C1096`,
  consumer_cyclical: `INE101A01026 INE280A01028 INE585B01010 INE066A01021 INE494B01023 INE155A01022 INE758T01015 INE917I01010 US98850P1093 KYG3777B1032 INE849A01020 US7223041028 INE775A01035
    KYG040111059 INE158A01026 INE053A01029 KYG7170M1033 HK0027032686 ZAE000351946 INE465A01025 INE388Y01029 KYG6525F1028 KYG6470A1168 KYG5479M1050 INE00H001014 KYG982AW1003
    INE323A01026 CNE1000048K8 INE883A01011 CNE100006M58 KYG7800X1079 CNE100001TR7 INE761H01022 KYG5496K1242 KR7012330007 JP3976300008 INE01EA01019 INE935N01020`,
  communication: `INE397D01024 LU1778762911 KYG532631028 INE121J01017 INE663F01032 DE000A12DM80 INE669E01016 CNE100006V65 SA0007879543 ZAE000042164 DE0005470306 AEE000401019 KYG1098A1013`,
  consumer_defensive: `INE030A01027 INE239A01024 CNE0000018R8 INE154A01025 INE192R01011 INE216A01030 INE192A01025 CNE100004272 INE200M01039 KYG960071028 INE854D01024 INE196A01026 GB00BDCPN049
    KYG210961051 INE102D01028 SG1T56930848 MXP320321310 INE259A01022 HK0291001490 KYG5074A1004`,
  energy: `INE002A01018 CNE1000002R0 CNE1000002Q2 INE522F01014 INE213A01029 BRPETRACNPR6 BRPETRACNOR9 INE029A01011 SA14TG012N13 INE242A01010 INE094A01015 CNE1000004Q8 PLPKN0000018
    INE347G01014 BMG9456A1009`,
  materials: `INE481G01011 INE021A01026 INE047A01021 INE318A01026 INE343H01029 DE000EVNK013 INE647A01010 INE628A01036 CNE1000004R6 INE079A01024 INE195A01028 INE169A01031`,
  utilities: `INE733E01010 INE752E01010 HK0002007356 HK0006000050 HK0003000038 INE814H01029 INE245A01021 INE129A01019 BMG2178K1009 CNE000001G87 NZCENE0001S6 NZMELE0002S7 HK0836012952
    KYG3066L1014 INE848E01016 SG1R50925390 INE813H01021 CNE100001T80 INE121E01018`,
  real_estate: `HK0016000132 DE000A1ML7J1 KYG2177B1014 KYG5223Y1089 JP3899600005 JP3893200000 KYG2108Y1052 BMG4587L1090 JP3505000004 KYG9593A1040 INE211B01039 INE271C01023 INE670K01029
    HK0688002218 HK0083000502 JP3409000001 SGXE62145532 HK0012000102 INE811K01011 INE484J01027 AEE000301011 INE093I01010`,
};
/** Für die vielen kleinen Firmen: Wörter im Namen, die ihre Branche eindeutig nennen. Mehrdeutige wie „Power“ oder „Electronics“ fehlen. */
const WORDS = [
  [/\b(bank\w*|banco|bancorp|bancshares|bankshares|insurance|assurance|securities|financial (group|holdings?|services)|financials?|asset management)\b/i, "financials"],
  [/\b(pharma\w*|biopharma\w*|biotech\w*|therapeutics|medical|hospitals?|healthcare|health care|biologics|laborator(y|ies)|biosciences?)\b/i, "health"],
  [/\b(reit|real estate|propert(y|ies)|realty|land development)\b/i, "real_estate"],
  [/\b(cement|steel|chemicals?|mining|gold|paper|fertili[sz]ers?|petrochemicals?)\b/i, "materials"],
  [/\b(semiconductors?|software|microelectronics)\b/i, "technology"],
  [/\b(petroleum|oil|coal|drilling)\b/i, "energy"],
  [/\b(telecom\w*|telekom\w*|entertainment)\b/i, "communication"],
  [/\b(foods?|beverages?|dairy|brewery|breweries|supermarkets?)\b/i, "consumer_defensive"],
  [/\b(automobiles?|automotive|motors?|apparel|hotels?|restaurants?)\b/i, "consumer_cyclical"],
  [/\b(airlines?|airports?|shipping|shipbuilding|railway|logistics|engineering|aerospace|construction)\b/i, "industrials"],
  [/\b(electric utilit\w*|water supply|electricity)\b/i, "utilities"],
];
const UNIT = 100_000;

let last = 0;
async function get(url, name) {
  const file = join(cache, name);
  if (existsSync(file)) return readFileSync(file, "utf8");
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, last + 150 - Date.now())));
  last = Date.now();
  const response = await fetch(url, { headers: { "User-Agent": contact, Accept: "*/*" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  const text = await response.text();
  writeFileSync(file, text);
  return text;
}

const tag = (xml, name) => new RegExp(`<${name}[^>]*>([^<]*)</${name}>`).exec(xml)?.[1]?.trim() ?? null;

const tickers = JSON.parse(await get("https://www.sec.gov/files/company_tickers_mf.json", "tickers.json"));
const [cikAt, seriesAt, symbolAt] = ["cik", "seriesId", "symbol"].map((field) => tickers.fields.indexOf(field));

/** Aktien der neuesten Meldung eines Fonds mit ihrem Anteil. */
async function holdings(ticker) {
  const row = tickers.data.find((r) => r[symbolAt] === ticker);
  if (!row) throw new Error(`Fonds nicht gefunden: ${ticker}`);
  const list = await get(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${row[seriesAt]}&type=NPORT-P&owner=include&count=10&output=atom`, `${ticker}.atom`);
  const accession = /<accession-number>([\d-]+)<\/accession-number>/.exec(list)?.[1];
  if (!accession) throw new Error(`Keine Meldung gefunden: ${ticker}`);
  const xml = await get(`https://www.sec.gov/Archives/edgar/data/${row[cikAt]}/${accession.replaceAll("-", "")}/primary_doc.xml`, `${ticker}.xml`);
  const stocks = [...xml.matchAll(/<invstOrSec>([\s\S]*?)<\/invstOrSec>/g)]
    .map(([, block]) => ({
      name: tag(block, "name"),
      lei: tag(block, "lei"),
      isin: /<isin value="([^"]+)"/.exec(block)?.[1] ?? null,
      weight: Number(tag(block, "pctVal")),
      type: tag(block, "assetCat"),
      country: tag(block, "invCountry"),
      currency: tag(block, "curCd") ?? /currencyConditional curCd="([A-Z]+)"/.exec(block)?.[1] ?? null,
    }))
    .filter((h) => (h.type === "EC" || h.type === "EP") && h.weight > 0 && h.country);
  return { date: tag(xml, "repPdDate"), stocks };
}

const members = {};
for (const [index, fund] of Object.entries(INDEX_FUNDS)) members[index] = await holdings(fund);
const isinsOf = (index, test = () => true) => new Set(members[index].stocks.filter(test).map((s) => s.isin));
const CHINA = new Set([...isinsOf("china"), ...isinsOf("ftse_em", (s) => s.country === "HK" || s.country === "CN")]);
const HONG_KONG = isinsOf("pacific", (s) => s.currency === "HKD");
const AMERICA = isinsOf("sp500");
const COUNTRY_BY_CURRENCY = { USD: "US", HKD: "CN", TWD: "TW", KRW: "KR", GBP: "GB", NOK: "NO", SEK: "SE", DKK: "DK", CAD: "CA", AUD: "AU", SGD: "SG", JPY: "JP", MYR: "MY", ZAR: "ZA" };

/**
 * Manche Fonds melden den Ort der Eintragung (Tencent: Kaimaninseln), andere den der Börse (Hongkong). Gefragt
 * ist, wo die Firma zu Hause ist. Das sagt der Index, in dem sie liegt, sonst die Währung, in der sie gehandelt wird.
 */
function countryOf({ isin, country, currency }) {
  const seat = knownSeat(isin ?? "");
  if (seat) return seat;
  if (CHINA.has(isin) || isin?.startsWith("CNE")) return "CN";
  if (HONG_KONG.has(isin)) return "HK";
  if (AMERICA.has(isin)) return "US";
  const isAbroad = OFFSHORE.has(country) || ((country === "IE" || country === "LU") && currency === "USD");
  return (isAbroad && COUNTRY_BY_CURRENCY[currency]) || country;
}

/** Erst über die ISIN, dann über die Firma: Stamm- und Vorzugsaktien haben verschiedene ISINs. */
const sectorBy = new Map();
for (const [sector, funds] of Object.entries(SECTOR_FUNDS)) {
  for (const fund of funds) {
    for (const { isin, lei } of (await holdings(fund)).stocks) {
      for (const id of [isin, lei]) if (id && id !== "N/A" && !sectorBy.has(id)) sectorBy.set(id, sector);
    }
  }
}

for (const [sector, isins] of Object.entries(KNOWN)) for (const isin of isins.trim().split(/\s+/)) if (!sectorBy.has(isin)) sectorBy.set(isin, sector);
const sectorOf = ({ isin, lei, name }) => sectorBy.get(isin) ?? sectorBy.get(lei) ?? WORDS.find(([pattern]) => pattern.test(name ?? ""))?.[1];

const result = {};
const open = new Map();
for (const [index, { date, stocks }] of Object.entries(members)) {
  const total = stocks.reduce((sum, s) => sum + s.weight, 0);
  const weights = {};
  let known = 0;
  for (const s of stocks) {
    const sector = sectorOf(s);
    const share = s.weight / total;
    if (sector) known += share;
    else open.set(s.isin ?? s.name, { name: s.name, isin: s.isin, share: Math.max(share, open.get(s.isin ?? s.name)?.share ?? 0) });
    const country = countryOf(s);
    weights[country] ??= Array(SECTORS.length + 1).fill(0);
    weights[country][sector ? SECTORS.indexOf(sector) : SECTORS.length] += share * UNIT;
  }
  const rows = Object.entries(weights)
    .map(([country, row]) => [country, row.map(Math.round)])
    .filter(([, row]) => row.some((w) => w > 0))
    .sort((a, b) => b[1].reduce((x, y) => x + y) - a[1].reduce((x, y) => x + y));
  result[index] = { asOf: date, weights: Object.fromEntries(rows) };
  console.log(`${index.padEnd(14)} ${INDEX_FUNDS[index].padEnd(5)} ${date}  ${String(stocks.length).padStart(5)} Aktien, Branche bekannt: ${(known * 100).toFixed(1)} %`);
}
const lines = Object.entries(result).map(([index, { asOf, weights }]) => `  "${index}": { "asOf": "${asOf}", "weights": ${JSON.stringify(weights)} }`);
writeFileSync(OUT, `{\n${lines.join(",\n")}\n}\n`);

console.log("\nGrößte Aktien ohne Branche:");
for (const { name, isin, share } of [...open.values()].sort((a, b) => b.share - a.share).slice(0, 40)) console.log(`${(share * 100).toFixed(2)} ${isin} ${name}`);
