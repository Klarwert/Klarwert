import { z } from "zod";
import { httpRequest } from "@/lib/sync/native";

/**
 * OpenFIGI, das offene Wertpapierverzeichnis: Welche Kürzel hat eine ISIN an welcher Börse?
 *
 * Yahoo kennt zu vielen ISINs nur die Heimatbörse, für Amazon also New York in Dollar, obwohl es
 * unter AMZ.DE auch Kurse aus Frankfurt hat. Das Verzeichnis schließt diese Lücke. Es kostet nichts,
 * braucht keine Anmeldung und erfährt nur die ISIN.
 */

const URL = "https://api.openfigi.com/v3/mapping";

/** Börsenkürzel bei OpenFIGI und die passende Endung bei Yahoo, alle in Euro, beste zuerst. */
const EXCHANGES: [string, string][] = [
  ["GY", ".DE"], ["GF", ".F"], ["GS", ".SG"], ["GM", ".MU"], ["GD", ".DU"], ["GH", ".HM"], ["GI", ".HA"], ["GB", ".BE"],
  ["NA", ".AS"], ["FP", ".PA"], ["IM", ".MI"], ["SM", ".MC"], ["AV", ".VI"], ["BB", ".BR"], ["PL", ".LS"], ["FH", ".HE"],
];

const ResponseSchema = z.array(z.object({ data: z.array(z.object({ ticker: z.string().nullish(), exchCode: z.string().nullish() })).nullish() }));

/** Mögliche Kurssymbole mit Euro-Notierung. Leer, wenn das Verzeichnis nichts kennt oder nicht antwortet. */
export async function euroSymbolsFor(isin: string): Promise<string[]> {
  try {
    const response = await httpRequest({
      method: "POST",
      url: URL,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify([{ idType: "ID_ISIN", idValue: isin }]),
    });
    if (response.status !== 200) return [];
    const listings = ResponseSchema.parse(JSON.parse(response.body))[0]?.data ?? [];
    return EXCHANGES.flatMap(([code, suffix]) => {
      const ticker = listings.find((l) => l.exchCode === code)?.ticker;
      return ticker && /^[A-Z0-9]{1,12}$/i.test(ticker) ? [`${ticker.toUpperCase()}${suffix}`] : [];
    });
  } catch {
    // Das Verzeichnis ist nur eine Hilfe. Ohne Antwort sucht Klarwert über den Namen weiter.
    return [];
  }
}
