import { invoke } from "@tauri-apps/api/core";
import { SyncError } from "./types";

/**
 * Zugang zum nativen Teil (src-tauri/src/http.rs, scalable.rs, bank_login.rs).
 *
 * Bank-Schnittstellen erlauben keine Aufrufe aus einer Webseite (kein CORS). Der native Teil ruft
 * sie auf und lässt dabei nur die Adressen aus src-tauri/src/http_rules.json zu.
 */

export interface HttpRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string;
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
    throw new SyncError("network", e instanceof Error ? e.message : String(e));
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
  return invoke<string | null>("open_bank_login", { url, redirectUrl, title });
}
