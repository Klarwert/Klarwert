import { format as formatDateWith } from "date-fns";
import type { ColumnRole } from "@/lib/import/bankProfiles";
import { toRoleIndex, type FileFormat } from "@/lib/import/fileFormat";

/**
 * Wege, etwas beizutragen. Klarwert schickt dabei nie selbst etwas ab: Es baut eine Adresse mit
 * ausgefülltem Formular, und erst im Browser entscheidet der Mensch, ob er es abschickt.
 */

const APP_REPO = "https://github.com/Klarwert/Klarwert";
const RULES_REPO = "https://github.com/Klarwert/Klarwert-Community-Rules";
/** GitHub weist längere Adressen ab. */
export const MAX_URL_LENGTH = 7000;

const query = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");

export type ReportKind = "bug" | "idea";

/** Passend zur Auswahl im Formular bug_report.yml */
export function systemName(userAgent = navigator.userAgent): "macOS" | "Windows" | "Linux" {
  if (/Windows/i.test(userAgent)) return "Windows";
  return /Mac/i.test(userAgent) ? "macOS" : "Linux";
}

/** Erste Zeile als Überschrift, damit man die Meldung in der Liste wiedererkennt. */
function headline(text: string): string {
  const line = text.trim().split("\n")[0].trim();
  return line.length > 70 ? `${line.slice(0, 67).trimEnd()}…` : line;
}

export function reportUrl(kind: ReportKind, text: string, version: string): string {
  // Reserve für Adresse, Überschrift und die Zeichen, die beim Kodieren länger werden.
  let body = text.trim();
  const build = () =>
    `${APP_REPO}/issues/new?${query(
      kind === "bug"
        ? { template: "bug_report.yml", title: `Fehler: ${headline(text)}`, what: body, version, os: systemName() }
        : { template: "feature_request.yml", title: `Idee: ${headline(text)}`, problem: body },
    )}`;
  while (build().length > MAX_URL_LENGTH) body = `${body.slice(0, Math.floor(body.length * 0.9))}…`;
  return build();
}

export const reportText = (kind: ReportKind, text: string, version: string) =>
  kind === "bug" ? `${text.trim()}\n\nKlarwert ${version}, ${systemName()}` : text.trim();

export const rulesIssueUrl = (title: string, body: string) => `${RULES_REPO}/issues/new?${query({ title, body })}`;

/** GitHub legt die Datei in einer eigenen Kopie an und bietet sie als Änderungsvorschlag an. */
export const rulesFileUrl = (folder: "merchants" | "bank-profiles", name: string, content: unknown) =>
  `${RULES_REPO}/new/main/${folder}?${query({ filename: `${name}.json`, value: `${JSON.stringify(content, null, 2)}\n` })}`;

const PERSONAL = [
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/, // IBAN, auch in Vierergruppen
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i,
  /\d{8,}/, // Konto-, Karten- und Kundennummern
];

/** Warnt vor dem Veröffentlichen, wenn ein Text nach Kontodaten aussieht. */
export const looksPersonal = (text: string) => PERSONAL.some((pattern) => pattern.test(text));

/** Ist eine Datenzeile als Überschrift gewählt, stünden echte Buchungen in den Spaltennamen. */
const looksLikeData = (header: string) => looksPersonal(header) || /\d{1,4}[.\-/]\d{1,2}[.\-/]\d{2,4}/.test(header) || /\d[.,]\d{2}\b/.test(header);

const SAMPLE: Partial<Record<ColumnRole, string>> = {
  counterparty: "Musterladen",
  counterparty_outgoing: "Musterladen",
  purpose: "Einkauf Beispiel",
};

export interface BankProfile {
  name: string;
  country: "DE";
  status: "active";
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
  date_format: string;
  decimal_format: "de" | "en";
  headers: string[];
  column_map: Partial<Record<ColumnRole, string>>;
  import_all_columns: boolean;
  sample_rows: string[][];
}

/**
 * Beschreibt nur den Aufbau einer Datei: Spaltennamen, Zuordnung, Schreibweise. Die Beispielzeile ist
 * frei erfunden, aus der echten Datei wird keine einzige Buchung übernommen. null = nicht teilbar.
 */
export function buildBankProfile(format: FileFormat, bankName: string): BankProfile | null {
  const { headers, detected } = format.file;
  if (headers.length > 40 || headers.some((h) => h.length > 100 || looksLikeData(h))) return null;
  const roles = toRoleIndex(format.roles);
  const sample = headers.map(() => "");
  for (const [role, index] of Object.entries(roles)) sample[index] = SAMPLE[role as ColumnRole] ?? "";
  for (const role of ["date", "value_date"] as const) {
    const index = roles[role];
    if (index !== undefined) sample[index] = formatDateWith(new Date(2026, 0, 2), detected.dateFormat);
  }
  if (roles.amount !== undefined) sample[roles.amount] = detected.decimalFormat === "de" ? "-12,34" : "-12.34";
  return {
    name: bankName.trim(),
    country: "DE",
    status: "active",
    delimiter: detected.delimiter ?? ";",
    encoding: detected.encoding.toLowerCase().startsWith("utf") ? "utf-8" : "windows-1252",
    date_format: detected.dateFormat,
    decimal_format: detected.decimalFormat,
    headers,
    column_map: Object.fromEntries(Object.entries(roles).map(([role, index]) => [role, headers[index]])),
    import_all_columns: Object.values(format.roles).includes("keep"),
    sample_rows: [sample],
  };
}

export function bankProfileIssueUrl(profile: BankProfile): string {
  const body = [
    `Aufbau der Datei von **${profile.name}**. Die Beispielzeile ist erfunden.`,
    `\`\`\`json\n${JSON.stringify(profile, null, 2)}\n\`\`\``,
    "Erstellt mit Klarwert.",
  ].join("\n\n");
  return rulesIssueUrl(`Bank-Profil: ${profile.name}`, body);
}

/** Dateiname im Community-Repo, dieselbe Regel wie dort in scripts/validate.mjs */
const fileSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const bankProfileFileUrl = (profile: BankProfile) => rulesFileUrl("bank-profiles", fileSlug(profile.name), profile);
