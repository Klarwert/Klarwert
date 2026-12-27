import { create } from "zustand";
import { getAllSettings, getSetting, setSetting } from "@/db/repositories/settings";
import i18n from "@/i18n";
import { loadCalculatorMemory } from "@/lib/calculatorMemory";
import { rememberedAccent, rememberedPalette, rememberedTheme, rememberLook, type Accent, type Palette, type Theme } from "@/lib/look";

interface SettingsState {
  loaded: boolean;
  currency: string;
  importReminderDays: number;
  kirchensteuerAktiv: boolean;
  kirchensteuerSatz: 8 | 9;
  onboardingDone: boolean;
  /** Der Musterhaushalt ist geladen */
  demoData: boolean;
  dateDisplayFormat: "dd.MM.yyyy" | "dd.MM.yy" | "dd/MM/yyyy" | "MM/dd/yyyy" | "yyyy-MM-dd";
  language: string;
  theme: Theme;
  palette: Palette;
  accent: Accent;
  /** Verdeckt alle Beträge, z. B. unterwegs oder beim Bildschirmteilen */
  privacyMode: boolean;
  /** Nur Symbole in der Seitenleiste */
  sidebarCollapsed: boolean;
  /** 0: nie. Wirkt nur mit App-Passwort. */
  autoLockMinutes: number;
  /** Sperrt mit dem Bildschirm. Wirkt nur mit App-Passwort. */
  lockWithScreen: boolean;
  load: () => Promise<void>;
  setCurrency: (currency: string) => Promise<void>;
  setImportReminderDays: (days: number) => Promise<void>;
  setKirchensteuer: (aktiv: boolean, satz: 8 | 9) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  setDateDisplayFormat: (format: SettingsState["dateDisplayFormat"]) => Promise<void>;
  setLanguage: (lang: string) => Promise<void>;
  setPrivacyMode: (on: boolean) => Promise<void>;
  setSidebarCollapsed: (on: boolean) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  loaded: false,
  currency: "EUR",
  importReminderDays: 30,
  kirchensteuerAktiv: false,
  kirchensteuerSatz: 8,
  onboardingDone: false,
  demoData: false,
  dateDisplayFormat: "dd.MM.yyyy",
  language: i18n.language,
  theme: rememberedTheme(),
  palette: rememberedPalette(),
  accent: rememberedAccent(),
  privacyMode: false,
  sidebarCollapsed: false,
  autoLockMinutes: 15,
  lockWithScreen: true,

  load: async () => {
    const all = await getAllSettings();
    const onboardingDone = all.onboarding_done === "1";
    // Vor der Einrichtung hat noch niemand eine Sprache gewählt, dann gilt die des Systems.
    const lang = onboardingDone ? all.language : i18n.language;
    if (!onboardingDone && lang !== all.language) await setSetting("language", lang);
    await i18n.changeLanguage(lang);
    rememberLook({ language: lang, theme: all.theme, palette: all.palette, accent: all.accent_color });
    await loadCalculatorMemory(all);
    set({
      loaded: true,
      currency: all.currency ?? "EUR",
      importReminderDays: Number(all.import_reminder_days ?? "30"),
      kirchensteuerAktiv: all.kirchensteuer_aktiv === "1",
      kirchensteuerSatz: all.kirchensteuer_satz === "9" ? 9 : 8,
      onboardingDone,
      demoData: all.demo_data === "1",
      dateDisplayFormat: all.date_display_format ?? "dd.MM.yyyy",
      language: lang,
      theme: all.theme ?? "system",
      palette: all.palette,
      accent: all.accent_color,
      privacyMode: all.privacy_mode === "1",
      sidebarCollapsed: all.sidebar_collapsed === "1",
      autoLockMinutes: Number(all.auto_lock_minutes),
      lockWithScreen: all.lock_with_screen === "1",
    });
  },

  setCurrency: async (currency) => {
    await setSetting("currency", currency);
    set({ currency });
  },

  setImportReminderDays: async (days) => {
    await setSetting("import_reminder_days", String(days));
    set({ importReminderDays: days });
  },

  setKirchensteuer: async (aktiv, satz) => {
    await setSetting("kirchensteuer_aktiv", aktiv ? "1" : "0");
    await setSetting("kirchensteuer_satz", String(satz) as "8" | "9");
    set({ kirchensteuerAktiv: aktiv, kirchensteuerSatz: satz });
  },

  completeOnboarding: async () => {
    await setSetting("onboarding_done", "1");
    set({ onboardingDone: true, demoData: (await getSetting("demo_data")) === "1" });
  },

  setDateDisplayFormat: async (format) => {
    await setSetting("date_display_format", format);
    set({ dateDisplayFormat: format });
  },

  setLanguage: async (lang) => {
    await setSetting("language", lang);
    await i18n.changeLanguage(lang);
    rememberLook({ language: lang, theme: get().theme, palette: get().palette, accent: get().accent });
    set({ language: lang });
  },

  setPrivacyMode: async (on) => {
    await setSetting("privacy_mode", on ? "1" : "0");
    set({ privacyMode: on });
  },

  setSidebarCollapsed: async (on) => {
    set({ sidebarCollapsed: on });
    await setSetting("sidebar_collapsed", on ? "1" : "0");
  },
}));
