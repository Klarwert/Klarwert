import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { writesDone } from "@/db/client";
import { setSetting } from "@/db/repositories/settings";
import i18n from "@/i18n";
import { errorText } from "@/lib/errors";

/**
 * Neue Versionen suchen und installieren. Laden, Unterschrift prüfen und Ersetzen erledigt der native Teil
 * (`src-tauri/src/update.rs`).
 */
const DOWNLOAD_PAGE = "https://github.com/Klarwert/Klarwert/releases/latest";

/** Liefert die neue Versionsnummer oder null, wenn die App aktuell ist. */
export const findUpdate = () => invoke<string | null>("update_check");

/** Schaltet die Suche beim Start an oder aus. Wer das selbst entschieden hat, wird nicht mehr danach gefragt. */
export async function setUpdateSearch(on: boolean): Promise<void> {
  await setSetting("check_updates_on_startup", on ? "1" : "0");
  await setSetting("update_question_done", "1");
}

let running = false;

/** Der Hinweis bleibt stehen, bis man ihn schließt. Mit fester Kennung stapelt er sich nicht nach jedem Entsperren. */
const OFFER = "update-available";

/** Lädt die zuletzt gefundene Version, ersetzt Klarwert damit und startet neu. Meldet sich unten mit dem Stand. */
export async function installUpdate(version: string): Promise<void> {
  if (running) return;
  running = true;
  toast.dismiss(OFFER);
  const id = toast.loading(i18n.t("app:update.loading", { version, percent: 0 }), { duration: Infinity });
  try {
    const progress = new Channel<number>((percent) => toast.loading(i18n.t("app:update.loading", { version, percent }), { id }));
    await invoke("update_download", { progress });
    toast.loading(i18n.t("app:update.installing"), { id });
    // Der Neustart darf kein laufendes Speichern abschneiden.
    await writesDone();
    await invoke("update_install");
  } catch (e) {
    toast.error(i18n.t("app:update.failed"), {
      id,
      description: errorText(e),
      closeButton: true,
      action: { label: i18n.t("app:update.download"), onClick: () => void openUrl(DOWNLOAD_PAGE) },
    });
  }
  running = false;
}

/** Zeigt die neue Version mit einem Knopf, der sie gleich installiert. */
export function offerUpdate(version: string): void {
  if (running) return;
  toast.info(i18n.t("app:update.available", { version }), {
    id: OFFER,
    duration: Infinity,
    closeButton: true,
    action: { label: i18n.t("app:update.install"), onClick: () => void installUpdate(version) },
  });
}

/** macOS: Klarwert läuft noch vom Installationsfenster und kann sich dort nicht aktualisieren. */
export const mustMoveToApplications = () => invoke<boolean>("must_move_to_applications");

/** Legt Klarwert in „Programme“ und startet es von dort. */
export async function moveToApplications(): Promise<void> {
  await writesDone();
  await invoke("move_to_applications");
}
