import { useEffect, useState } from "react";
import { isOwnAccent } from "@/lib/look";
import { parseHex, readableOn, type Rgb } from "@/lib/readableColor";
import { useSettingsStore } from "@/stores/settingsStore";

const DARK = "(prefers-color-scheme: dark)";

/** Aktuelles Erscheinungsbild. „system“ folgt dem Betriebssystem, auch wenn es sich zur Laufzeit ändert. */
export function useTheme(): "light" | "dark" {
  const theme = useSettingsStore((s) => s.theme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.(DARK).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(DARK);
    if (!query) return;
    const update = () => setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return theme === "system" ? (systemDark ? "dark" : "light") : theme;
}

/** Schreibt das Erscheinungsbild an das Dokument, damit die Farben aus index.css greifen. */
export function useApplyTheme(): void {
  const theme = useTheme();
  const palette = useSettingsStore((s) => s.palette);
  const accent = useSettingsStore((s) => s.accent);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.palette = palette;
    root.dataset.accent = accent;
    root.style.removeProperty("--brand");
    if (!isOwnAccent(accent)) return;
    const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim().split(/\s+/).map(Number) as Rgb;
    root.style.setProperty("--brand", readableOn(parseHex(accent), [token("--surface"), token("--canvas")]).join(" "));
  }, [theme, palette, accent]);
}
