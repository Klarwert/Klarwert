import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { renewedCode } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";
import { RenewCodeDialog } from "./RenewCodeDialog";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const reload = vi.fn();
const original = window.location;
beforeEach(() => {
  sessionStorage.clear();
  reload.mockReset();
  invoke.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
  useProtectionStore.setState({ status: { state: "ready", place: "password", detail: null, key_id: "k" } });
});
afterEach(() => Object.defineProperty(window, "location", { configurable: true, value: original }));

const renew = (password: string) => {
  fireEvent.change(screen.getByLabelText("App-Passwort"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Code erneuern" }));
};

it("fragt nach dem Passwort, lädt danach neu und merkt sich, was beim alten Code geblieben ist", async () => {
  invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(2);
  render(<RenewCodeDialog onClose={vi.fn()} />);
  renew("falsch");
  expect(await screen.findByText(/Das Passwort stimmt nicht/)).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
  expect(renewedCode()).toBeNull();

  renew("richtig");
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenLastCalledWith("protection_renew_code", { password: "richtig" });
  expect(renewedCode()).toBe(2);
});

it("sagt bei einem Fehler, dass der alte Code gilt, und geht nur mit Neuladen weiter", async () => {
  invoke.mockRejectedValueOnce("Kein Platz auf dem Laufwerk");
  render(<RenewCodeDialog onClose={vi.fn()} />);
  renew("richtig");
  expect(await screen.findByRole("alert")).toHaveTextContent("Dein bisheriger Code gilt, bis Thesarium dir einen neuen zeigt. Grund: Kein Platz auf dem Laufwerk");
  expect(renewedCode()).toBeNull();
  expect(screen.queryByRole("button", { name: "Abbrechen" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  expect(reload).toHaveBeenCalledOnce();
});
