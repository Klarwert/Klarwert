import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { listBankConnections, type BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { useProtectionStore } from "@/stores/protectionStore";
import { PasswordAdvice, usePasswordAdvice } from "./PasswordAdvice";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/db/repositories/bankConnections", () => ({ listBankConnections: vi.fn() }));
vi.mock("@/db/repositories/settings", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

const place = (at: "keychain" | "password") => useProtectionStore.setState({ status: { state: "ready", place: at, detail: null, key_id: "k" } });

function Probe({ relevant = true }: { relevant?: boolean }) {
  const advice = usePasswordAdvice(relevant);
  return advice.open === undefined ? null : advice.open ? <PasswordAdvice onLater={advice.dismiss} /> : <p>Bank verbinden</p>;
}
const show = (relevant?: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Probe relevant={relevant} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  place("keychain");
  const saved: Record<string, string> = { password_advice_done: "0" };
  vi.mocked(listBankConnections).mockResolvedValue([]);
  vi.mocked(getSetting).mockImplementation(((key: string) => Promise.resolve(saved[key])));
  vi.mocked(setSetting).mockImplementation(((key: string, value: string) => Promise.resolve(void (saved[key] = value))));
});

it("rät vor der ersten Bank zum App-Passwort und fragt nach „Später“ nicht noch einmal", async () => {
  const { unmount } = show();
  expect(await screen.findByText("Vorher ein App-Passwort festlegen?")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Später" }));
  expect(await screen.findByText("Bank verbinden")).toBeVisible();
  unmount();
  show();
  expect(await screen.findByText("Bank verbinden")).toBeVisible();
});

it("öffnet das Festlegen gleich dort", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "App-Passwort festlegen" }));
  await waitFor(() => expect(screen.getByLabelText("Neues Passwort")).toBeVisible());
});

it("schweigt mit App-Passwort, ab der zweiten Bank und wo Thesarium keinen Zugang speichert", async () => {
  place("password");
  const first = show();
  expect(await screen.findByText("Bank verbinden")).toBeVisible();
  first.unmount();

  place("keychain");
  const third = show(false);
  expect(await screen.findByText("Bank verbinden")).toBeVisible();
  third.unmount();

  vi.mocked(listBankConnections).mockResolvedValue([{ name: "C24" } as BankConnectionWithAccounts]);
  show();
  expect(await screen.findByText("Bank verbinden")).toBeVisible();
});
