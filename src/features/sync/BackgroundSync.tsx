import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useFileImport } from "@/features/import/useFileImport";
import { createBackupIfDue } from "@/lib/backups";
import { updateCommunityDataIfDue } from "@/lib/communityRules";
import { showErrorToast } from "@/lib/errorToast";
import { useSyncActions } from "./useSync";

/** So genau trifft Thesarium die geplante Uhrzeit. Die Prüfung kostet nur ein paar Abfragen. */
const SCHEDULE_INTERVAL_MS = 60_000;
const SLOW_INTERVAL_MS = 30 * 60_000;

/** Hält Konten, Kurse, Importordner und Sicherungen aktuell, solange die App offen ist. Ob ein Abruf fällig ist, entscheidet die Logik. */
export function BackgroundSync() {
  const { t } = useTranslation("profil");
  const queryClient = useQueryClient();
  const { syncInBackground } = useSyncActions();
  const { scanInBackground } = useFileImport();
  useEffect(() => {
    const scan = () => void scanInBackground().catch((e) => console.warn("[Importordner] Suche fehlgeschlagen", e));
    const sync = () => void syncInBackground().catch((e) => console.warn("[Sync] Hintergrundabruf fehlgeschlagen", e));
    const slow = () => {
      scan();
      void createBackupIfDue()
        .then(async (created) => {
          if (!created) return;
          if (!created.verified) showErrorToast(t("backup.damaged"));
          await queryClient.invalidateQueries({ queryKey: ["auto-backups"] });
        })
        .catch((e) => console.warn("[Sicherung] Automatische Sicherung fehlgeschlagen", e));
    };
    sync();
    slow();
    void updateCommunityDataIfDue()
      .then((changed) => (changed ? queryClient.invalidateQueries() : undefined))
      .catch((e) => console.warn("[Community] Aktualisierung fehlgeschlagen", e));
    const timers = [setInterval(sync, SCHEDULE_INTERVAL_MS), setInterval(slow, SLOW_INTERVAL_MS)];
    // Wer gerade im Browser einen Kontoauszug geladen hat, sieht ihn beim Zurückkehren schon eingelesen.
    // Nach dem Ruhezustand oder ohne Internet Verpasstes holt Thesarium ebenfalls sofort nach.
    const back = () => {
      scan();
      sync();
    };
    window.addEventListener("focus", back);
    window.addEventListener("online", sync);
    return () => {
      timers.forEach(clearInterval);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", sync);
    };
  }, [syncInBackground, scanInBackground, queryClient, t]);
  return null;
}
