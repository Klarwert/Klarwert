import { createElement } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { writesDone } from "@/db/client";
import { getSetting, setSetting } from "@/db/repositories/settings";
import i18n from "@/i18n";
import { createAutoBackup } from "@/lib/backups";
import { errorText } from "@/lib/errors";

/**
 * Neue Versionen suchen und installieren. Laden, Unterschrift prüfen und Ersetzen erledigt der native Teil
 * (`src-tauri/src/update.rs`).
 */
const DOWNLOAD_PAGE = "https://github.com/Thesarium/Thesarium/releases/latest";
const CHANGELOG_PAGE = "https://github.com/Thesarium/Thesarium/blob/main/CHANGELOG.md";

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

/** Lädt die zuletzt gefundene Version, ersetzt Thesarium damit und startet neu. Meldet sich unten mit dem Stand. */
export async function installUpdate(version: string): Promise<void> {
  if (running) return;
  running = true;
  toast.dismiss(OFFER);
  const id = toast.loading(i18n.t("app:update.loading", { version, percent: 0 }), { duration: Infinity });
  try {
    const progress = new Channel<number>((percent) => toast.loading(i18n.t("app:update.loading", { version, percent }), { id }));
    await invoke("update_download", { progress });
    toast.loading(i18n.t("app:update.backup"), { id });
    // Klappt die Sicherung nicht, etwa weil die Datenbank beschädigt ist, ist das Update oft gerade die Hilfe. Bevor eine neue
    // Version die Datenbank umbaut, legt sie außerdem selbst eine an.
    await createAutoBackup().catch((e: unknown) => console.warn("[Update] Keine Sicherung vor dem Update", e));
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

export const openChangelog = () => openUrl(CHANGELOG_PAGE);

const link = (label: "app:update.notes" | "app:update.skip", onClick: () => void) =>
  createElement("button", { type: "button", className: "underline underline-offset-2", onClick }, i18n.t(label));

export async function skipUpdate(version: string): Promise<void> {
  toast.dismiss(OFFER);
  await setSetting("skipped_update", version);
}

/** Beim Start gefunden: Eine übersprungene Version meldet sich nicht noch einmal, erst die nächste. */
export async function announceUpdate(version: string): Promise<void> {
  if ((await getSetting("skipped_update")) !== version) offerUpdate(version);
}

/** Zeigt die neue Version mit einem Knopf, der sie gleich installiert. */
export function offerUpdate(version: string): void {
  if (running) return;
  toast.info(i18n.t("app:update.available", { version }), {
    id: OFFER,
    duration: Infinity,
    closeButton: true,
    description: createElement("span", { className: "flex gap-3" }, link("app:update.notes", () => void openChangelog()), link("app:update.skip", () => void skipUpdate(version))),
    action: { label: i18n.t("app:update.install"), onClick: () => void installUpdate(version) },
  });
}

/** macOS: Thesarium läuft noch vom Installationsfenster und kann sich dort nicht aktualisieren. */
export const mustMoveToApplications = () => invoke<boolean>("must_move_to_applications");

/** Legt Thesarium in „Programme“ und startet es von dort. */
export async function moveToApplications(): Promise<void> {
  await writesDone();
  await invoke("move_to_applications");
}
