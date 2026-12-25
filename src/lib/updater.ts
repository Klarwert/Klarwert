import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";

/**
 * Fragt GitHub nach der neuesten Version und öffnet bei Bedarf die Download-Seite. Klarwert lädt und
 * startet selbst keine Programme: Das hielte einen Weg offen, über den fremder Code auf den Rechner
 * kommen könnte.
 */
const LATEST_RELEASE = "https://api.github.com/repos/Klarwert/Klarwert/releases/latest";
const DOWNLOAD_PAGE = "https://github.com/Klarwert/Klarwert/releases/latest";

export function isNewerVersion(candidate: string, current: string): boolean {
  const parts = (version: string) => version.replace(/^v/, "").split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** Liefert die neue Versionsnummer oder null, wenn die App aktuell ist. */
export async function findUpdate(): Promise<string | null> {
  const response = await fetch(LATEST_RELEASE, { headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { tag_name: tag } = (await response.json()) as { tag_name?: unknown };
  if (typeof tag !== "string" || !/^v?\d+\.\d+\.\d+/.test(tag)) throw new Error("Unerwartete Antwort");
  return isNewerVersion(tag, await getVersion()) ? tag.replace(/^v/, "") : null;
}

export function openDownloadPage(): Promise<void> {
  return openUrl(DOWNLOAD_PAGE);
}
