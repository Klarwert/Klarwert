import { z } from "zod";
import { isAccent, PALETTES, type Accent } from "@/lib/look";
import { WAY_PREFERENCES } from "@/lib/providers/ways";
import { SYNC_INTERVALS } from "@/lib/sync/schedule";

export interface SettingDefinition<T> {
  key: string;
  schema: z.ZodType<T>;
  default: T;
}

export const SETTINGS_REGISTRY = {
  // General
  currency: {
    key: "currency",
    schema: z.string(),
    default: "EUR",
  },
  date_display_format: {
    key: "date_display_format",
    schema: z.enum(["dd.MM.yyyy", "dd.MM.yy", "dd/MM/yyyy", "MM/dd/yyyy", "yyyy-MM-dd"]),
    default: "dd.MM.yyyy",
  },
  language: {
    key: "language",
    schema: z.string(),
    default: "de" as string, // assuming default
  },
  theme: {
    key: "theme",
    schema: z.enum(["system", "light", "dark"]),
    default: "system",
  },
  accent_color: {
    key: "accent_color",
    schema: z.custom<Accent>(isAccent),
    default: "match" as Accent,
  },
  palette: {
    key: "palette",
    schema: z.enum(PALETTES),
    default: "amethyst",
  },
  sidebar_collapsed: {
    key: "sidebar_collapsed",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  /** Stand von Erkennung und Händlerliste („2.4“). Ändert er sich, werden ältere Buchungen einmal neu geprüft. */
  detection_version: {
    key: "detection_version",
    schema: z.string().max(20),
    default: "0",
  },
  onboarding_done: {
    key: "onboarding_done",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  
  /** Diese Version hat der Nutzer übersprungen, erst die nächste meldet sich beim Start wieder. */
  skipped_update: {
    key: "skipped_update",
    schema: z.string(),
    default: "",
  },

  // Sicherheit
  /** Wie oft Thesarium von selbst eine Sicherung anlegt. Vor jedem Update gibt es immer eine. */
  auto_backup: {
    key: "auto_backup",
    schema: z.enum(["daily", "weekly", "off"]),
    default: "daily",
  },
  /** Mit App-Passwort: sperrt nach so vielen Minuten ohne Eingabe. 0 schaltet es ab. */
  auto_lock_minutes: {
    key: "auto_lock_minutes",
    schema: z.enum(["0", "1", "5", "15", "60"]),
    default: "15",
  },
  /** Mit App-Passwort: sperrt auch, sobald der Bildschirm gesperrt wird. */
  lock_with_screen: {
    key: "lock_with_screen",
    schema: z.enum(["0", "1"]),
    default: "1",
  },
  /** Die Frage nach einem App-Passwort vor der ersten Bank ist beantwortet. */
  password_advice_done: {
    key: "password_advice_done",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  /** Kennung des Schlüssels, dessen Wiederherstellungscode der Nutzer notiert hat */
  recovery_code_noted: {
    key: "recovery_code_noted",
    schema: z.string(),
    default: "",
  },

  /** Der Musterhaushalt ist geladen. Für erfundene Daten braucht niemand einen Wiederherstellungscode. */
  demo_data: {
    key: "demo_data",
    schema: z.enum(["0", "1"]),
    default: "0",
  },

  // Tax / Features
  kirchensteuer_aktiv: {
    key: "kirchensteuer_aktiv",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  kirchensteuer_satz: {
    key: "kirchensteuer_satz",
    schema: z.enum(["8", "9"]),
    default: "8",
  },

  // Updates
  check_updates_on_startup: {
    key: "check_updates_on_startup",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  /** Wurde die Frage nach der Suche schon beantwortet? */
  update_question_done: {
    key: "update_question_done",
    schema: z.enum(["0", "1"]),
    default: "0",
  },

  community_last_check: {
    key: "community_last_check",
    schema: z.string(),
    default: "",
  },
  /** Stand der mitgelieferten Händlerliste (seedMerchants.ts) */
  merchant_list_version: {
    key: "merchant_list_version",
    schema: z.string(),
    default: "",
  },
  /** Zuletzt übernommener Stand von Händlern und Bankformaten */
  community_version: {
    key: "community_version",
    schema: z.string(),
    default: "",
  },

  // Notifications
  notification_level: {
    key: "notification_level",
    schema: z.enum(["all", "warning", "critical", "none"]),
    default: "all",
  },
  notify_transfer_detected: {
    key: "notify_transfer_detected",
    schema: z.enum(["0", "1"]),
    default: "1",
  },
  import_reminder_days: {
    key: "import_reminder_days",
    schema: z.string(),
    default: "30",
  },
  notify_contract_detected: {
    key: "notify_contract_detected",
    schema: z.enum(["0", "1"]),
    default: "1",
  },

  // Quotes
  quotes_enabled: {
    key: "quotes_enabled",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  quotes_provider: {
    key: "quotes_provider",
    schema: z.string(),
    default: "yahoo",
  },
  quotes_privacy_accepted: {
    key: "quotes_privacy_accepted",
    // 1 = nur Yahoo, 2 = auch das Verzeichnis OpenFIGI
    schema: z.enum(["0", "1", "2"]),
    default: "0",
  },

  quotes_last_refresh: {
    key: "quotes_last_refresh",
    schema: z.string(),
    default: "",
  },
  /** Der Kursanbieter bremst, bis dahin fragt Thesarium nicht (Zeitstempel in ms) */
  quotes_paused_until: {
    key: "quotes_paused_until",
    schema: z.string().regex(/^\d+$/),
    default: "0",
  },

  // Import
  /** Ordner, in dem Thesarium nach neuen Kontoauszügen schaut */
  import_watch: {
    key: "import_watch",
    schema: z.enum(["off", "downloads", "own"]),
    default: "off",
  },

  // Synchronisierung
  /** Welcher Weg zu den Daten einer Bank oben steht, siehe lib/providers/ways.ts */
  preferred_way: {
    key: "preferred_way",
    schema: z.enum(WAY_PREFERENCES),
    default: "recommended",
  },
  sync_interval: {
    key: "sync_interval",
    schema: z.enum(SYNC_INTERVALS),
    default: "hours",
  },
  sync_time: {
    key: "sync_time",
    schema: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    default: "08:00",
  },
  /** 0 = Sonntag */
  sync_weekday: {
    key: "sync_weekday",
    schema: z.string().regex(/^[0-6]$/),
    default: "1",
  },
  /** Angeforderte, aber nie bestätigte TANs bei comdirect (Schutz vor einer Kontosperre) */
  comdirect_open_tans: {
    key: "comdirect_open_tans",
    schema: z.string().regex(/^\d+$/),
    default: "0",
  },

  // Anzeige
  privacy_mode: {
    key: "privacy_mode",
    schema: z.enum(["0", "1"]),
    default: "0",
  },
  /** Eigene Reihenfolge der Karten auf der Übersicht */
  dashboard_order: {
    key: "dashboard_order",
    schema: z.string().max(500),
    default: "",
  },
  dashboard_hidden_widgets: {
    key: "dashboard_hidden_widgets",
    schema: z.string(),
    default: "",
  },
  portfolio_benchmark: {
    key: "portfolio_benchmark",
    schema: z.string(),
    default: "IE00B4L5Y983",
  },

  /** Händlerpaare, die nach Meinung des Nutzers nicht dasselbe sind, je Zeile eines, siehe merchantDuplicates.ts */
  merchant_duplicates_kept: {
    key: "merchant_duplicates_kept",
    schema: z.string(),
    default: "",
  },

  /** Auswahl im Depot-Vergleich als JSON, siehe CompareTab.tsx */
  depot_compare: {
    key: "depot_compare",
    schema: z.string(),
    default: "",
  },

  /** Eingaben und gespeicherte Rechnungen als JSON, siehe calculatorMemory.ts */
  calculator_inputs: {
    key: "calculator_inputs",
    schema: z.string(),
    default: "",
  },
  calculator_scenarios: {
    key: "calculator_scenarios",
    schema: z.string(),
    default: "",
  },
} as const satisfies Record<string, SettingDefinition<any>>;

export type SettingsRegistryType = typeof SETTINGS_REGISTRY;
export type SettingsKeys = keyof SettingsRegistryType;

// Infer the SettingsMap type automatically from the registry schemas
export type SettingsMap = {
  [K in SettingsKeys]: z.infer<SettingsRegistryType[K]["schema"]>;
};

export function getDefaultSettings(): SettingsMap {
  const defaults: Partial<SettingsMap> = {};
  for (const [key, def] of Object.entries(SETTINGS_REGISTRY)) {
    // @ts-expect-error (dynamic assignment of default value)
    defaults[key as SettingsKeys] = def.default;
  }
  return defaults as SettingsMap;
}

export function parseSettingValue<K extends SettingsKeys>(key: K, value: unknown): SettingsMap[K] {
  const schema = SETTINGS_REGISTRY[key].schema;
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    return parsed.data as SettingsMap[K];
  }
  console.warn(`[Settings] Invalid value for ${key}: ${value}. Using default.`);
  return SETTINGS_REGISTRY[key].default as SettingsMap[K];
}
