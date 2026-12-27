// Muss vor dem ersten Lesen laufen. In `main.tsx` käme es zu spät: Der Bau legt gemeinsame Teile in Dateien, die früher laufen.
import "@/lib/umzug";

/**
 * Sprache und Erscheinungsbild stehen in der verschlüsselten Datenbank. Der Sperrbildschirm braucht
 * beides schon vorher, deshalb liegt eine Kopie im Speicher der Webansicht.
 */
const KEY = "thesarium-look";

export type Theme = "system" | "light" | "dark";
/** Flächen, Text und Diagramme. Die Werte stehen in index.css. */
export const PALETTES = ["amethyst", "night", "graphite", "champagne", "copper", "midnight", "coral"] as const;
export type Palette = (typeof PALETTES)[number];
/** Farbe für Verlauf, Auswahl und Links. „match“ nimmt die der Farbwelt, sonst eine feste oder eine eigene (#rrggbb). */
export const ACCENTS = ["match", "blue", "violet", "rose", "copper", "gold", "green", "platinum"] as const;
export type Accent = (typeof ACCENTS)[number] | `#${string}`;

const HEX = /^#[0-9a-f]{6}$/i;
export const isOwnAccent = (accent: unknown): accent is `#${string}` => typeof accent === "string" && HEX.test(accent);
export const isAccent = (accent: unknown): accent is Accent => isOwnAccent(accent) || ACCENTS.some((a) => a === accent);

interface Look {
  language: string;
  theme: Theme;
  palette: Palette;
  accent: Accent;
}

function read(): Partial<Record<keyof Look, unknown>> {
  // Tests ohne Browser haben keinen Speicher.
  if (typeof window === "undefined") return {};
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<keyof Look, unknown>> | null) ?? {};
  } catch {
    return {};
  }
}

/** Ohne eigene Wahl gilt die Sprache des Systems. */
export function rememberedLanguage(): "de" | "en" {
  const { language } = read();
  if (language === "de" || language === "en") return language;
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
}

export function rememberedTheme(): Theme {
  const { theme } = read();
  return theme === "light" || theme === "dark" ? theme : "system";
}

export function rememberedPalette(): Palette {
  const { palette } = read();
  return PALETTES.find((p) => p === palette) ?? "amethyst";
}

export function rememberedAccent(): Accent {
  const { accent } = read();
  return isAccent(accent) ? accent : "match";
}

export function rememberLook(look: Look): void {
  localStorage.setItem(KEY, JSON.stringify(look));
}
