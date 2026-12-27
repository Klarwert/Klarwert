import type Database from "@tauri-apps/plugin-sql";

/** Die IBAN der eigenen Konten: An ihr erkennt Thesarium Umbuchungen am sichersten. */

const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g;

export const cleanIban = (value: string) => value.toUpperCase().replace(/\s+/g, "");

export function isValidIban(iban: string): boolean {
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

/** In Viererblöcken wie auf der Karte */
export const formatIban = (iban: string) => cleanIban(iban).replace(/(.{4})(?=.)/g, "$1 ");

/** Dateinamen trennen gern mit Unterstrich. Die Prüfziffer sortiert zufällig passende Zeichenfolgen aus. */
export function ibansIn(texts: string[]): string[] {
  return [
    ...new Set(
      texts
        .flatMap((text) => text.toUpperCase().replace(/[_.]/g, " ").match(IBAN) ?? [])
        .map(cleanIban)
        .filter(isValidIban),
    ),
  ];
}

/** Trägt die IBAN nach, wenn das Konto noch keine hat und kein anderes sie schon führt. */
export async function saveOwnIban(db: Database, assetId: number, iban: string | null | undefined): Promise<boolean> {
  if (!iban) return false;
  const result = await db.execute(
    `update assets set iban = $1 where id = $2 and coalesce(iban, '') = '' and coalesce(account_type, '') != 'depot'
       and not exists (select 1 from assets o where o.id != $2 and o.is_deleted = 0 and replace(upper(coalesce(o.iban, '')), ' ', '') = $1)`,
    [cleanIban(iban), assetId],
  );
  return result.rowsAffected > 0;
}
