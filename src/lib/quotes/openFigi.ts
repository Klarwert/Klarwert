import { z } from "zod";
import { httpRequest } from "@/lib/sync/native";
import { isIsin } from "./identifiers";
import { openFigiQueue } from "./queue";
import { QuoteError } from "./types";

/**
 * OpenFIGI, das offene Wertpapierverzeichnis: Welche Kürzel hat eine ISIN oder WKN an welcher Börse?
 *
 * Yahoo kennt zu vielen ISINs nur die Heimatbörse, für Amazon also New York in Dollar, obwohl es
 * unter AMZ.DE auch Kurse aus Frankfurt hat. Das Verzeichnis schließt diese Lücke. Es kostet nichts,
 * braucht keine Anmeldung und erfährt nur die Kennung.
 *
 * Ohne Anmeldung sind 25 Anfragen in der Minute erlaubt, jede mit bis zu 10 Kennungen. Einzeln gefragt
 * wäre ein großes Depot sofort darüber, deshalb sammelt Thesarium die Kennungen kurz und fragt gemeinsam.
 */

const URL = "https://api.openfigi.com/v3/mapping";
const MAX_PER_REQUEST = 10;
/** Die Warteschlange lässt je Sekunde nur wenige Kennungen durch. So lange kann noch eine dazukommen. */
const COLLECT_MS = 1_200;

/** Börsenkürzel bei OpenFIGI und die passende Endung bei Yahoo, alle in Euro, beste zuerst. */
const EXCHANGES: [string, string][] = [
  ["GY", ".DE"], ["GF", ".F"], ["GS", ".SG"], ["GM", ".MU"], ["GD", ".DU"], ["GH", ".HM"], ["GI", ".HA"], ["GB", ".BE"],
  ["NA", ".AS"], ["FP", ".PA"], ["IM", ".MI"], ["SM", ".MC"], ["AV", ".VI"], ["BB", ".BR"], ["PL", ".LS"], ["FH", ".HE"],
];

const ListingsSchema = z.array(z.object({ ticker: z.string().nullish(), exchCode: z.string().nullish() }));
const ResponseSchema = z.array(z.object({ data: ListingsSchema.nullish() }));

interface Lookup {
  id: string;
  resolve: (symbols: string[]) => void;
  reject: (error: QuoteError) => void;
}

let collected: Lookup[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Mögliche Kurssymbole mit Euro-Notierung zu einer ISIN oder WKN. Leer, wenn das Verzeichnis nichts kennt.
 * Antwortet es nicht, wirft der Aufruf `QuoteError`: Das heißt nicht, dass es keinen Kurs gibt.
 * `alone`: Jemand wartet auf genau diese Kennung, dann wird nichts gesammelt.
 */
export function euroSymbolsFor(id: string, alone = false): Promise<string[]> {
  return new Promise((resolve, reject) => {
    collected.push({ id, resolve, reject });
    clearTimeout(timer);
    if (alone || collected.length >= MAX_PER_REQUEST) void askDirectory();
    else timer = setTimeout(() => void askDirectory(), COLLECT_MS);
  });
}

async function askDirectory(): Promise<void> {
  const lookups = collected;
  collected = [];
  try {
    const body = JSON.stringify(lookups.map(({ id }) => ({ idType: isIsin(id) ? "ID_ISIN" : "ID_WERTPAPIER", idValue: id })));
    const response = await openFigiQueue.run(() => httpRequest({ method: "POST", url: URL, headers: { "Content-Type": "application/json", Accept: "application/json" }, body }));
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    const answers = ResponseSchema.parse(JSON.parse(response.body));
    lookups.forEach(({ resolve }, i) => resolve(toSymbols(answers[i]?.data ?? [])));
  } catch (e) {
    const error = e instanceof QuoteError ? e : new QuoteError("unavailable", `OpenFIGI: ${e instanceof Error ? e.message : String(e)}`);
    for (const { reject } of lookups) reject(error);
  }
}

function toSymbols(listings: z.infer<typeof ListingsSchema>): string[] {
  return EXCHANGES.flatMap(([code, suffix]) => {
    const ticker = listings.find((l) => l.exchCode === code)?.ticker;
    return ticker && /^[A-Z0-9]{1,12}$/i.test(ticker) ? [`${ticker.toUpperCase()}${suffix}`] : [];
  });
}
