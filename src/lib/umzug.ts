/**
 * Umzug vom alten Namen. Was sich die Webansicht gemerkt hat, begann bis 0.2.4 mit „klarwert“. `look.ts` holt es
 * als Erstes. Den Rest zieht der native Teil um (`src-tauri/src/umzug.rs`).
 */
const OLD = "klarwert";

export function takeOverStorage(storage: Storage): void {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "");
  for (const key of keys.filter((k) => k.startsWith(OLD))) {
    const next = `thesarium${key.slice(OLD.length)}`;
    const value = storage.getItem(key);
    if (value !== null && storage.getItem(next) === null) storage.setItem(next, value);
    storage.removeItem(key);
  }
}

if (typeof window !== "undefined" && window.localStorage) takeOverStorage(window.localStorage);
