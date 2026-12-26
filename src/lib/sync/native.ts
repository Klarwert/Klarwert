import { invoke } from "@tauri-apps/api/core";
import { SyncError, type SyncErrorCode } from "./types";
import type { ComdirectAccess, EnableBankingAccess } from "./vault";

/**
 * Zugang zum nativen Teil (src-tauri/src/http.rs, scalable.rs, bank_login.rs).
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
  "invalid_credentials",
  "session_expired",
  "login_failed",
  "login_cancelled",
  "login_timeout",
  "no_accounts",
  "bank_unavailable",
  "not_registered",
  "unexpected",
];

export function nativeError(e: unknown): SyncError {
  const message = e instanceof Error ? e.message : String(e);
  return new SyncError(NATIVE_CODES.find((code) => message.startsWith(code)) ?? "network", message);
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
  const output = await invoke<CliOutput | null>("scalable_cli", {
    command,
    cursor: cursors.cursor ?? null,
    cryptoCursor: cursors.cryptoCursor ?? null,
  });
  if (!output) throw new SyncError("not_installed");
  return output;
}

/** Öffnet die Anmeldeseite der Bank und liefert die Rücksprungadresse, null bei Abbruch. */
export async function openBankLogin(url: string, redirectUrl: string, title: string): Promise<string | null> {
  try {
    return await invoke<string | null>("open_bank_login", { url, redirectUrl, title });
  } catch (e) {
    throw nativeError(e);
  }
}

/** Schließt das Anmeldefenster. `openBankLogin` liefert dann null. */
export const closeBankLogin = (): Promise<void> => invoke("close_bank_login");
