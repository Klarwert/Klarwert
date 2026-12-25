import { findByFingerprint } from "@/db/repositories/importProfiles";
import { BUILTIN_BANK_PROFILES, type ColumnRole } from "@/lib/import/bankProfiles";
import { computeHeaderFingerprint } from "@/lib/import/fingerprint";
import { guessColumnRoles, hasInvertedAmounts } from "@/lib/import/heuristics";
import { buildParsedFile, findBalanceHint, type BalanceHint, type ParsedFile, type RawGridResult } from "@/lib/import/parseFile";

/** „keep“ nimmt die Spalte als Zusatzfeld mit. */
export type FileRole = ColumnRole | "keep" | "ignore";
export type RoleIndex = Partial<Record<ColumnRole, number>>;

/** Alles, was über den Aufbau eines Kontoauszugs bekannt ist. */
export interface FileFormat {
  file: ParsedFile;
  roles: Record<number, FileRole>;
  profileId: number | null;
  profileName: string | null;
  /** Empfänger und Zweck stehen in einem Feld (comdirect). */
  splitPurpose: boolean;
  /** Ohne Rückfrage verwendbar */
  certain: boolean;
  edited: boolean;
  balanceHint: BalanceHint | null;
}

export function toRoleIndex(roles: Record<number, FileRole>): RoleIndex {
  const map: RoleIndex = {};
  for (const [column, role] of Object.entries(roles)) if (role !== "ignore" && role !== "keep") map[role] = Number(column);
  return map;
}

const COUNTERPARTY_ROLES: ColumnRole[] = ["counterparty", "counterparty_incoming", "counterparty_outgoing"];

const hasCounterparty = (index: RoleIndex) => COUNTERPARTY_ROLES.some((r) => index[r] !== undefined);

export const isUsable = (index: RoleIndex) =>
  index.date !== undefined && index.amount !== undefined && (hasCounterparty(index) || index.purpose !== undefined);

/** Erkennt den Aufbau: zuerst über eine bekannte Vorlage, sonst über Spaltennamen und Inhalt. */
export async function readFormat(raw: RawGridResult, headerRow: number): Promise<FileFormat> {
  const file = buildParsedFile(raw, headerRow);
  const balanceHint = findBalanceHint(raw.grid.slice(0, headerRow));
  const roles: Record<number, FileRole> = {};
  const profile = await findByFingerprint(computeHeaderFingerprint(file.headers));
  if (profile) {
    file.headers.forEach((_, i) => (roles[i] = profile.import_all_columns ? "keep" : "ignore"));
    for (const [role, header] of Object.entries(profile.column_map_json)) {
      const index = file.headers.indexOf(header);
      if (index !== -1) roles[index] = role as ColumnRole;
    }
    const builtin = BUILTIN_BANK_PROFILES.find((p) => p.name === profile.name);
    return {
      file,
      roles,
      balanceHint,
      profileId: profile.id,
      profileName: profile.name,
      splitPurpose: builtin?.extractCounterpartyFromPurpose === true,
      certain: isUsable(toRoleIndex(roles)),
      edited: false,
    };
  }
  const guess = guessColumnRoles(file.headers, file.rows);
  file.headers.forEach((_, i) => (roles[i] = "keep"));
  for (const [role, index] of Object.entries(guess.roles)) roles[index] = role as ColumnRole;
  return { file, roles, balanceHint, profileId: null, profileName: null, splitPurpose: false, certain: guess.certain, edited: false };
}

export function amountsAreInverted(format: FileFormat, isCreditCard: boolean): boolean {
  const column = toRoleIndex(format.roles).amount;
  return column !== undefined && hasInvertedAmounts(format.file.headers, format.file.rows.map((r) => r[column] ?? ""), isCreditCard);
}

/** Beschreibung der Datei, wie sie alle Import-Funktionen erwarten. */
export function describeSource(format: FileFormat, filename: string, invertAmounts: boolean) {
  const roleToIndex = toRoleIndex(format.roles);
  return {
    filename,
    profileId: format.profileId,
    headers: format.file.headers,
    rows: format.file.rows,
    roleToIndex,
    roleByColumn: format.roles,
    extractCounterpartyFromPurpose: format.splitPurpose || !hasCounterparty(roleToIndex),
    invertAmounts,
    dateFormat: format.file.detected.dateFormat,
    decimalFormat: format.file.detected.decimalFormat,
  };
}
