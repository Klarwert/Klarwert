import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { showErrorToast } from "@/lib/errorToast";
import { errorText } from "@/lib/errors";
import { lockApp } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";

const CHECK_MS = 10_000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

/** Ein Fehler beim Sperren darf nicht unbemerkt bleiben: Wer sperrt, geht vielleicht gerade weg. */
export const lockNow = () => lockApp().catch((e: unknown) => showErrorToast(errorText(e)));

/** Sperrt nach einer Pause, mit dem Bildschirm und mit Cmd+L oder Strg+L. Alles nur, wenn ein App-Passwort gesetzt ist. */
export function useAutoLock(): void {
  const hasPassword = useProtectionStore((s) => s.status?.place === "password");
  const minutes = useSettingsStore((s) => s.autoLockMinutes);
  const withScreen = useSettingsStore((s) => s.lockWithScreen);

  useEffect(() => {
    if (!hasPassword) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "l") return;
      event.preventDefault();
      void lockNow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasPassword]);

  // Meldet der native Teil (src-tauri/src/screen_lock.rs)
  useEffect(() => {
    if (!hasPassword || !withScreen) return;
    const listening = listen("screen-locked", () => void lockNow());
    return () => void listening.then((stop) => stop());
  }, [hasPassword, withScreen]);

  useEffect(() => {
    if (!hasPassword || minutes === 0) return;
    let last = Date.now();
    let locking = false;
    // Gezählt wird die Uhrzeit, nicht der Takt: Nach dem Aufklappen des Laptops ist sofort gesperrt.
    const check = () => {
      if (locking || Date.now() - last < minutes * 60_000) return;
      locking = true;
      void lockNow().then(() => (locking = false));
    };
    const onActivity = () => {
      check();
      last = Date.now();
    };
    const timer = setInterval(check, CHECK_MS);
    for (const event of ACTIVITY) window.addEventListener(event, onActivity, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      for (const event of ACTIVITY) window.removeEventListener(event, onActivity, { capture: true });
    };
  }, [hasPassword, minutes]);
}
