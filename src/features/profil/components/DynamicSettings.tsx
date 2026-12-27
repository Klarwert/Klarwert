import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ColorPicker } from "./ColorPicker";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getAllSettings, setSetting } from "@/db/repositories/settings";
import { SETTINGS_REGISTRY, type SettingDefinition, type SettingsKeys, type SettingsMap } from "@/lib/settings/registry";
import { useSettingsStore } from "@/stores/settingsStore";

/**
 * Was hier steht, sieht der Nutzer. Alles andere in der Registry sind interne Merker oder hat an anderer
 * Stelle ein eigenes Bedienelement.
 */
const GROUPS = {
  look: ["language", "theme", "palette", "privacy_mode", "currency", "date_display_format"],
  notifications: ["notification_level", "import_reminder_days", "notify_transfer_detected", "notify_contract_detected"],
  tax: ["kirchensteuer_aktiv", "kirchensteuer_satz"],
} as const satisfies Record<string, SettingsKeys[]>;

const SELECT_OPTIONS = {
  theme: { system: "theme.system", light: "theme.light", dark: "theme.dark" },
  language: { de: "language.de", en: "language.en" },
  currency: { EUR: "currency.EUR", USD: "currency.USD", CHF: "currency.CHF", GBP: "currency.GBP" },
  date_display_format: {
    "dd.MM.yyyy": "dateFormat.ddMMyyyy",
    "dd.MM.yy": "dateFormat.ddMMyy",
    "dd/MM/yyyy": "dateFormat.ddSlashMMSlashyyyy",
    "MM/dd/yyyy": "dateFormat.MMSlashddSlashyyyy",
    "yyyy-MM-dd": "dateFormat.yyyyMMdd",
  },
  notification_level: {
    all: "notificationLevel.all",
    warning: "notificationLevel.warning",
    critical: "notificationLevel.critical",
    none: "notificationLevel.none",
  },
  kirchensteuer_satz: { "8": "churchTax.8", "9": "churchTax.9" },
} as const satisfies Partial<Record<SettingsKeys, Record<string, string>>>;

/** Diese Einstellungen erklären sich nicht von selbst. */
const HINTS = ["privacy_mode", "currency", "import_reminder_days", "kirchensteuer_aktiv"] as const satisfies SettingsKeys[];
const hintKey = (key: SettingsKeys) => HINTS.find((k) => k === key);

export function DynamicSettings() {
  const { t } = useTranslation(["profil", "app"]);
  const [settings, setSettings] = useState<Partial<SettingsMap> | null>(null);
  const loadStore = useSettingsStore((s) => s.load);

  useEffect(() => {
    void getAllSettings().then(setSettings);
  }, []);

  if (!settings) return null;

  async function updateSetting<K extends SettingsKeys>(key: K, value: SettingsMap[K]) {
    setSettings((prev) => ({ ...prev, [key]: value }));
    await setSetting(key, value);
    void loadStore();
  }

  const isVisible = (key: SettingsKeys) => {
    // Die Kirchensteuer gibt es so nur in Deutschland, den Satz braucht nur, wer sie zahlt.
    if (key === "kirchensteuer_aktiv") return settings.language === "de";
    if (key === "kirchensteuer_satz") return settings.language === "de" && settings.kirchensteuer_aktiv === "1";
    // Ohne Hinweise gibt es auch nichts auszuwählen.
    if (key === "import_reminder_days" || key.startsWith("notify_")) return settings.notification_level !== "none";
    return true;
  };

  return (
    <div className="space-y-8">
      {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => {
        const keys: SettingsKeys[] = GROUPS[group].filter(isVisible);
        if (keys.length === 0) return null;
        return (
          <SettingsGroup key={group} title={t(`settingsCategories.${group}`)}>
            {keys.map((key) => {
              // Farbwelt und Akzentfarbe teilen sich eine Zeile.
              if (key === "palette")
                return (
                  <ColorPicker
                    key={key}
                    palette={settings.palette ?? "amethyst"}
                    accent={settings.accent_color ?? "match"}
                    onPalette={(palette) => void updateSetting("palette", palette)}
                    onAccent={(accent) => void updateSetting("accent_color", accent)}
                  />
                );
              const def = SETTINGS_REGISTRY[key] as unknown as SettingDefinition<any>;
              const value = settings[key] ?? def.default;
              const options = key in SELECT_OPTIONS ? SELECT_OPTIONS[key as keyof typeof SELECT_OPTIONS] : null;
              const id = `setting-${key}`;
              const hint = hintKey(key);
              return (
                <SettingsRow key={key} htmlFor={id} label={(t as any)(`settingsKeys.${key}`) as string} hint={hint && t(`settingsHints.${hint}`)}>
                  {options ? (
                    <Select value={String(value)} onValueChange={(v) => void updateSetting(key, v)}>
                      <SelectTrigger id={id} className="w-[230px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(options).map(([option, labelKey]) => (
                          <SelectItem key={option} value={option}>
                            {t(`settingsValues.${labelKey}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : def.default === "0" || def.default === "1" ? (
                    <Switch id={id} checked={value === "1"} onCheckedChange={(on) => void updateSetting(key, on ? "1" : "0")} />
                  ) : (
                    <Input id={id} type="number" min={0} className="w-[90px] text-right" value={String(value)} onChange={(e) => void updateSetting(key, e.target.value)} />
                  )}
                </SettingsRow>
              );
            })}
          </SettingsGroup>
        );
      })}
    </div>
  );
}
