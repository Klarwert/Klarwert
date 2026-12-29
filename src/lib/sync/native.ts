import { invoke } from "@tauri-apps/api/core";
import { SyncError, type SyncErrorCode } from "./types";
import type { ComdirectAccess, EnableBankingAccess } from "./vault";

/**
 * Zugang zum nativen Teil (src-tauri/src/http.rs, scalable.rs, bank_login.rs, key_file.rs).
 *
 * Bank-Schnittstellen erlauben keine Aufrufe aus einer Webseite (kein CORS). Der native Teil ruft
 * sie auf und lässt dabei nur die Adressen aus src-tauri/src/http_rules.json zu.
 */

/**
 * Womit sich der native Teil anmeldet (src-tauri/src/auth.rs). Schlüssel, Kennwörter und Zugangsmarken kommen
 * nie hierher zurück. `access` gibt es nur bei der Einrichtung, solange der Zugang noch nicht gespeichert ist.
 */
export type HttpAuth =
  | { kind: "enableBanking"; access?: EnableBankingAccess }
  | { kind: "comdirectLogin"; session: string; pin: string; access?: ComdirectAccess }
  | { kind: "comdirectConfirmed"; session: string }
  | { kind: "comdirect"; session: string }
  | { kind: "alpaca" };

export interface HttpRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  auth?: HttpAuth;
}

/** So beginnen Fehler, die nichts mit der Verbindung zu tun haben. */
const NATIVE_CODES: SyncErrorCode[] = [
  "invalid_key",
  "missing_credentials",
  "vault_unreadable",
  "program_unconfirmed",
  "invalid_credentials",
  "session_expired",
  "login_failed",
  "login_cancelled",
  "login_timeout",
  "no_accounts",
  "bank_unavailable",
  "not_registered",
  "access_locked",
  "pin_stopped",
  "method_unsupported",
  "tan_timeout",
  "unexpected",
];

export function nativeError(e: unknown, otherwise: SyncErrorCode = "network"): SyncError {
  const message = e instanceof Error ? e.message : String(e);
  const code = NATIVE_CODES.find((c) => message.startsWith(c));
  // Hinter dem Code steht höchstens noch, was für eine Fehlermeldung an Thesarium hilft.
  return code ? new SyncError(code, message.slice(code.length).replace(/^:\s*/, "") || undefined) : new SyncError(otherwise, message);
}

async function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw nativeError(e, "unexpected");
  }
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export async function httpRequest(request: HttpRequest): Promise<HttpResponse> {
  try {
    return await invoke<HttpResponse>("http_request", { request });
  } catch (e) {
    throw nativeError(e);
  }
}

export function parseJson<T>(response: HttpResponse): T {
  try {
    return JSON.parse(response.body) as T;
  } catch {
    throw new SyncError("unexpected", `Antwort ist kein JSON (HTTP ${response.status})`);
  }
}

export interface CliOutput {
  exit_code: number;
  stdout: string;
  stderr: string;
}

export type ScalableCommand = "whoami" | "portfolios" | "holdings" | "cash" | "transactions";

export async function scalableCli(
  command: ScalableCommand,
  cursors: { cursor?: string | null; cryptoCursor?: string | null } = {},
): Promise<CliOutput> {
  const output = await call<CliOutput | null>("scalable_cli", {
    command,
    cursor: cursors.cursor ?? null,
    cryptoCursor: cursors.cryptoCursor ?? null,
  });
  if (!output) throw new SyncError("not_installed");
  return output;
}

/** Das gefundene Programm. Aufgerufen wird es erst, wenn der Nutzer genau diesen Pfad bestätigt hat. */
export const scalableProgram = () => call<{ path: string; approved: boolean } | null>("scalable_program");

export const approveScalableProgram = (path: string) => call<void>("scalable_approve", { path });

/** Dateidialog für den Schlüssel von Enable Banking, `null` bei Abbruch */
export const pickKeyFile = () => call<{ name: string; pem: string } | null>("pick_key_file");

/** Legt die zuletzt gewählte Schlüsseldatei in den Papierkorb. Eine andere Datei erreicht dieser Aufruf nicht. */
export const trashKeyFile = () => call<void>("trash_key_file");

/** Öffnet die Anmeldung im Browser des Nutzers. Der native Teil lässt nur Adressen von Enable Banking zu. */
export const openBankPage = (url: string) => call<void>("open_bank_page", { url });

/** Ersatzweg: öffnet die Anmeldeseite in einem eigenen Fenster und liefert die Rücksprungadresse, null bei Abbruch. */
export async function openBankLogin(url: string, redirectUrl: string, title: string): Promise<string | null> {
  try {
    return await invoke<string | null>("open_bank_login", { url, redirectUrl, title });
  } catch (e) {
    throw nativeError(e);
  }
}

/** Schließt das Anmeldefenster. `openBankLogin` liefert dann null. */
export const closeBankLogin = (): Promise<void> => invoke("close_bank_login");
