import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";

/**
 * Zugangsdaten der Synchronisierung. Der native Teil (vault.rs) legt sie verschlüsselt in einer eigenen
 * Datei ab. Sie stehen nie in der Datenbank, in Backups oder in Logs.
 */

const VaultSchema = z.object({
  enableBanking: z.object({ appId: z.string(), privateKeyPem: z.string(), redirectUrl: z.string() }).optional(),
  comdirect: z.object({ clientId: z.string(), clientSecret: z.string(), username: z.string() }).optional(),
  /** Verbindungs-ID -> Sitzung bei Enable Banking */
  sessions: z.record(z.string(), z.string()).default({}),
});

export type Vault = z.infer<typeof VaultSchema>;

let cache: Vault | null = null;
let queue: Promise<unknown> = Promise.resolve();

export async function readVault(): Promise<Vault> {
  if (cache) return cache;
  const raw = await invoke<string | null>("vault_get");
  cache = raw ? parseVault(raw) : { sessions: {} };
  return cache;
}

/** Unlesbar heißt nicht leer. Sonst würde die nächste Änderung alle Zugangsdaten überschreiben. */
function parseVault(raw: string): Vault {
  try {
    return VaultSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("Die gespeicherten Zugangsdaten sind nicht lesbar. Entferne sie unter Einstellungen → „Verbundene Banken und Depots“ und melde dich neu an.");
  }
}

/** Änderungen laufen nacheinander, damit sich zwei gleichzeitige nicht überschreiben. */
export async function updateVault(change: (vault: Vault) => Vault): Promise<void> {
  const run = queue.then(async () => {
    const next = change(await readVault());
    await invoke("vault_set", { value: JSON.stringify(next) });
    cache = next;
  });
  queue = run.catch(() => undefined);
  await run;
}

export async function deleteVault(): Promise<void> {
  await invoke("vault_delete");
  cache = null;
}

/** Beim Löschen aller Daten: auch der Zugang zum Kursanbieter. */
export async function deleteAllSecrets(): Promise<void> {
  await deleteVault();
  const [key, secret] = await invoke<[string, string]>("get_api_credential");
  if (key || secret) await invoke("set_api_credential", { key: "", secret: "" });
}

export async function setSession(connectionId: number, sessionId: string | null): Promise<void> {
  await updateVault((vault) => {
    const sessions = { ...vault.sessions };
    if (sessionId) sessions[String(connectionId)] = sessionId;
    else delete sessions[String(connectionId)];
    return { ...vault, sessions };
  });
}

/** Nur für Tests. */
export function __resetVaultCache(): void {
  cache = null;
}
