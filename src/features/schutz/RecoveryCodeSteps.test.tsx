import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { useProtectionStore } from "@/stores/protectionStore";
import { RecoveryCodeSteps } from "./RecoveryCodeSteps";

const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23ME";
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(CODE) }));
vi.mock("@/db/repositories/settings", () => ({
  getSetting: (key: string) => Promise.resolve(settings.get(key) ?? ""),
  setSetting: (key: string, value: string) => Promise.resolve(void settings.set(key, value)),
}));

beforeEach(() => {
  settings.clear();
  useProtectionStore.setState({ status: { state: "ready", place: "keychain", key_id: "k1", has_data: true, detail: null } as never });
});

const show = (onDone: () => void) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecoveryCodeSteps onDone={onDone} />
    </QueryClientProvider>,
  );

it("lässt erst weiter, wenn die letzten Zeichen stimmen", async () => {
  const onDone = vi.fn();
  show(onDone);
  expect(await screen.findByLabelText(CODE)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Ich habe ihn abgelegt" }));

  const input = screen.getByRole("textbox");
  const finish = screen.getByRole("button", { name: "Fertig" });
  expect(finish).toBeDisabled();
  fireEvent.change(input, { target: { value: "0000" } });
  fireEvent.click(finish);
  expect(screen.getByRole("alert")).toHaveTextContent("Das passt nicht");
  // Zu wenige Zeichen genügen nicht, auch wenn sie stimmen.
  fireEvent.change(input, { target: { value: "me" } });
  fireEvent.click(finish);
  expect(onDone).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "23me" } });
  fireEvent.click(finish);
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(settings.get("recovery_code_noted")).toBe("k1");
});

it("fragt nicht noch einmal, wenn der Code schon abgelegt ist", async () => {
  settings.set("recovery_code_noted", "k1");
  const onDone = vi.fn();
  show(onDone);
  fireEvent.click(await screen.findByRole("button", { name: "Fertig" }));
  expect(onDone).toHaveBeenCalled();
});
