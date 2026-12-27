import type { SettingsTab } from "@/stores/navigationStore";

/** Einstellungen, die man über die Schnellsuche direkt findet. Der Schlüssel ist ihr Name in der Oberfläche. */
export const SETTINGS_ENTRIES = {
  allgemein: [
    "profil:settingsKeys.language",
    "profil:settingsKeys.theme",
    "profil:settingsKeys.currency",
    "profil:settingsKeys.date_display_format",
    "profil:settingsKeys.notification_level",
    "profil:settingsKeys.import_reminder_days",
    "profil:settingsKeys.kirchensteuer_aktiv",
  ],
  haushalt: ["profil:persons.title", "profil:persons.ownerMatrix"],
  banken: ["sync:settings.title", "sync:settings.credentials", "profil:quoteSettings.title", "profil:bankTemplates", "profil:customFields"],
  sicherheit: ["schutz:settings.password", "schutz:settings.autoLock", "schutz:settings.keyTitle", "schutz:code.label", "schutz:connections.title", "schutz:connections.all"],
  daten: ["profil:backup.autoTitle", "profil:backup.folder", "profil:backup.restoreAuto", "profil:backup.fileTitle", "profil:data.exportCsv", "profil:updateChecker.title", "schutz:remove.title"],
} as const satisfies Record<SettingsTab, readonly string[]>;
