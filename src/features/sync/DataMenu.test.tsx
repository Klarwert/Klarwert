import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import { useImportStore } from "@/stores/importStore";
import { useSyncStore } from "@/stores/syncStore";
import { DataMenu } from "./DataMenu";

const updateAll = vi.hoisted(() => vi.fn());
const connections = vi.hoisted(() => ({ list: [] as Partial<BankConnectionWithAccounts>[] }));
vi.mock("./useUpdateAll", () => ({ useUpdateAll: () => updateAll }));
vi.mock("./useSync", () => ({ useBankConnections: () => ({ data: connections.list }), useSyncActions: () => ({}) }));

/** Radix öffnet Menüs mit der Tastatur auch in jsdom zuverlässig. */
function open() {
  const button = screen.getByRole("button", { name: /Neue Daten holen/ });
  fireEvent.keyDown(button, { key: "Enter" });
  return button;
}

beforeEach(() => {
  vi.clearAllMocks();
  connections.list = [];
  useSyncStore.setState({ updating: false, running: [] });
  useImportStore.setState({ dialogOpen: false });
});

it("holt auf Wunsch sofort alles", () => {
  render(<DataMenu />);
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: /Buchungen und Kurse holen/ }));
  expect(updateAll).toHaveBeenCalledOnce();
  expect(useImportStore.getState().dialogOpen).toBe(false);
});

it("führt zum Verbinden und Einlesen, auch während gerade etwas läuft", () => {
  useSyncStore.setState({ updating: true });
  render(<DataMenu />);
  open();
  expect(screen.getByRole("menuitem", { name: /Wird geholt/ }).getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(screen.getByRole("menuitem", { name: /Bank verbinden oder Datei einlesen/ }));
  expect(useImportStore.getState().dialogOpen).toBe(true);
  expect(updateAll).not.toHaveBeenCalled();
});

it("sagt schon am Knopf, wenn eine Bank die Anmeldung braucht", () => {
  connections.list = [{ id: 1, status: "expired", last_sync_at: "2026-12-20T08:00:00.000Z" }];
  render(<DataMenu />);
  expect(open().getAttribute("aria-label")).toContain("Eine Bank braucht deine Anmeldung");
  expect(screen.getByRole("menuitem", { name: /Eine Bank braucht deine Anmeldung/ })).toBeTruthy();
});
