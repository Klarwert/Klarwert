import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSettingsStore } from "@/stores/settingsStore";
import { UpdateQuestion } from "./UpdateQuestion";

const invoke = vi.hoisted(() => vi.fn(() => Promise.resolve<string | null>("0.3.0")));
const info = vi.hoisted(() => vi.fn());
const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("sonner", () => ({ toast: { info, error: vi.fn() } }));
vi.mock("@/db/client", () => ({ writesDone: vi.fn() }));
vi.mock("@/db/repositories/settings", () => ({
  getSetting: (key: string) => Promise.resolve(saved.get(key) ?? "0"),
  setSetting: (key: string, value: string) => Promise.resolve(void saved.set(key, value)),
}));

const show = () => render(<QueryClientProvider client={new QueryClient()}><UpdateQuestion /></QueryClientProvider>);

beforeEach(() => {
  saved.clear();
  vi.clearAllMocks();
  useSettingsStore.setState({ demoData: false });
});

it("sucht nach einem Ja sofort und fragt nicht noch einmal", async () => {
  const { unmount } = show();
  fireEvent.click(await screen.findByRole("button", { name: "Ja, suchen" }));
  await waitFor(() => expect(info).toHaveBeenCalledWith("Thesarium 0.3.0 ist da.", expect.anything()));
  expect(saved.get("check_updates_on_startup")).toBe("1");
  expect(screen.queryByText(/nach Updates suchen/)).toBeNull();
  unmount();
  show();
  await Promise.resolve();
  expect(screen.queryByText(/nach Updates suchen/)).toBeNull();
});

it("fragt nach einem Nein niemanden im Netz und merkt sich die Antwort", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Nein" }));
  await waitFor(() => expect(screen.queryByText(/nach Updates suchen/)).toBeNull());
  expect(Object.fromEntries(saved)).toEqual({ check_updates_on_startup: "0", update_question_done: "1" });
  expect(invoke).not.toHaveBeenCalled();
});

it("lässt alle in Ruhe, die schon suchen oder nur Beispieldaten ansehen", async () => {
  saved.set("check_updates_on_startup", "1");
  const { unmount } = show();
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.queryByText(/nach Updates suchen/)).toBeNull();
  unmount();
  saved.clear();
  useSettingsStore.setState({ demoData: true });
  show();
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.queryByText(/nach Updates suchen/)).toBeNull();
});
