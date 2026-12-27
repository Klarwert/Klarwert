import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { lockApp } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useAutoLock } from "./useAutoLock";

const events = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, handler: () => void) => {
    events.set(name, handler);
    return Promise.resolve(() => void events.delete(name));
  }),
}));
vi.mock("@/lib/protection", () => ({ lockApp: vi.fn(() => Promise.resolve()) }));

const place = (at: "keychain" | "password") => useProtectionStore.setState({ status: { state: "ready", place: at, detail: null, key_id: "k" } });
beforeEach(() => {
  events.clear();
  vi.mocked(lockApp).mockClear();
  useSettingsStore.setState({ lockWithScreen: true, autoLockMinutes: 0 });
});

it("sperrt mit dem Bildschirm, solange es eingeschaltet ist", async () => {
  place("password");
  renderHook(() => useAutoLock());
  events.get("screen-locked")?.();
  expect(lockApp).toHaveBeenCalledOnce();

  act(() => useSettingsStore.setState({ lockWithScreen: false }));
  await waitFor(() => expect(events.has("screen-locked")).toBe(false));
});

it("sperrt ohne App-Passwort nie, denn danach käme niemand mehr hinein", () => {
  place("keychain");
  renderHook(() => useAutoLock());
  expect(events.size).toBe(0);
});
