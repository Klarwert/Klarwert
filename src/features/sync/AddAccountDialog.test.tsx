import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import type { SettingsMap } from "@/lib/settings/registry";
import { AddAccountDialog } from "./AddAccountDialog";

const invoke = vi.hoisted(() => vi.fn());
const settings = vi.hoisted<Partial<SettingsMap>>(() => ({ preferred_way: "recommended" }));
const receiveFiles = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/db/repositories/settings", () => ({
  getSetting: (key: keyof SettingsMap) => Promise.resolve(settings[key]),
  setSetting: (key: keyof SettingsMap, value: string) => Promise.resolve(void (Object.assign(settings, { [key]: value }))),
}));
vi.mock("@/features/import/useFileImport", () => ({ useFileImport: () => ({ receiveFiles, receivePaypal: vi.fn() }) }));
vi.mock("./useSync", () => ({ useSyncActions: () => ({ reload: vi.fn() }), useBankConnections: () => ({ data: [] }), useSyncErrorText: () => (code: string) => code }));

const BANKS = [
  { group: "dkb", code: "12030000", name: "DKB", server: "fints.dkb.de" },
  { group: "sparkasse", code: "72050000", name: "Stadtsparkasse Augsburg", server: "banking-by5.s-fints-pt-by.de" },
  { group: "sparkasse", code: "10050000", name: "Berliner Sparkasse", server: "banking-be3.s-fints-pt-be.de" },
];
let banks = BANKS;
let openAnswer: () => Promise<unknown>;

beforeEach(() => {
  banks = BANKS;
  settings.preferred_way = "recommended";
  settings.password_advice_done = "1";
  openAnswer = () => Promise.reject(new Error("nicht erwartet"));
  receiveFiles.mockClear();
  invoke.mockReset().mockImplementation((command: string) => {
    if (command === "fints_banks") return Promise.resolve(banks);
    if (command === "vault_overview") return Promise.resolve({ enableBanking: null, comdirect: null, sessions: {}, alpaca: false, unreadable: false });
    if (command === "fints_open") return openAnswer();
    return Promise.resolve(null);
  });
});

const open = (providerId: string | null) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AddAccountDialog open providerId={providerId} onOpenChange={vi.fn()} onCreateManually={vi.fn()} />
    </QueryClientProvider>,
  );
const cards = async () => (await screen.findAllByRole("button", { name: /Über Enable Banking|Direkt bei der Bank|Schnittstelle von comdirect/ })).map((b) => b.textContent);
const dropArea = () => screen.getByRole("button", { name: /Datei auswählen oder hierher ziehen/ });
const isBefore = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("Wege je Bank", () => {
  it("zeigt alle nebeneinander, den empfohlenen zuerst, und die Datei ohne weiteren Klick", async () => {
    open("dkb");
    const [first, second] = await cards();
    expect(first).toContain("Über Enable Banking");
    expect(first).toContain("Empfohlen");
    expect(second).toContain("Direkt bei der Bank (FinTS)");
    expect(second).not.toContain("Empfohlen");
    expect(dropArea()).toBeVisible();
  });

  it("stellt den bevorzugten Weg nach oben, die Empfehlung bleibt erkennbar", async () => {
    settings.preferred_way = "direct";
    open("dkb");
    const [first, second] = await cards();
    expect(first).toContain("FinTS");
    expect(second).toContain("Empfohlen");
  });

  it("rückt die Datei nach oben, wenn jemand Dateien bevorzugt", async () => {
    settings.preferred_way = "file";
    open("dkb");
    await cards();
    expect(isBefore(dropArea(), screen.getByRole("button", { name: /Über Enable Banking/ }))).toBe(true);
  });

  it("bietet FinTS ohne Registriernummer nicht an", async () => {
    banks = [];
    open("dkb");
    expect(await cards()).toHaveLength(1);
    expect(screen.queryByText(/FinTS/)).toBeNull();
  });

  it("nimmt eine Datei schon in der Übersicht der Anbieter an", async () => {
    open(null);
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    const file = new File(["a;b"], "umsaetze.csv");
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(receiveFiles).toHaveBeenCalledWith([file]));
  });
});

describe("Direkt bei der Bank anmelden", () => {
  const startAtSavingsBank = async () => {
    open("sparkasse");
    fireEvent.click(await screen.findByRole("button", { name: /Direkt bei der Bank/ }));
    return screen.findByLabelText("IBAN oder Bankleitzahl");
  };
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("findet die Sparkasse über die IBAN und sagt, wohin die PIN geht", async () => {
    const place = await startAtSavingsBank();
    expect(screen.queryByLabelText("PIN oder Passwort")).toBeNull();
    fireEvent.change(place, { target: { value: "DE44 7205 0000 0000 1234 56" } });
    expect(screen.getByText("Gefunden: Stadtsparkasse Augsburg")).toBeVisible();
    expect(screen.getByText(/banking-by5\.s-fints-pt-by\.de/)).toBeVisible();
    fireEvent.change(place, { target: { value: "99999999" } });
    expect(screen.getByText(/erreicht Thesarium über FinTS nicht/)).toBeVisible();
    expect(screen.queryByLabelText("PIN oder Passwort")).toBeNull();
  });

  it("vergisst die PIN nach einem Fehler und hält nach zwei Ablehnungen an", async () => {
    fireEvent.change(await startAtSavingsBank(), { target: { value: "72050000" } });
    openAnswer = () => Promise.reject(new Error("pin_stopped"));
    type("Anmeldename", "max");
    type("PIN oder Passwort", "geheim");
    fireEvent.click(screen.getByRole("button", { name: "Anmelden" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("pin_stopped")).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("fints_open", expect.objectContaining({ pin: "geheim", access: { bankCode: "72050000", user: "max" } }));
    expect(screen.getByLabelText("PIN oder Passwort")).toHaveValue("");
    type("PIN oder Passwort", "geheim");
    expect(screen.getByRole("button", { name: "Anmelden" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /bei der Bank angemeldet, weiter/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Anmelden" })).toBeEnabled());
    expect(invoke).toHaveBeenCalledWith("fints_allow_login", {});
  });
});
