import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import "@/i18n";
import type { SecurityReport } from "@/lib/security";
import { ExternalConnections } from "./ExternalConnections";
import { SecurityStatus } from "./SecurityStatus";

const mocks = vi.hoisted(() => ({
  checkSecurity: vi.fn(),
  disconnectEverything: vi.fn(),
  getServices: vi.fn(),
  setUpdateSearch: vi.fn(),
  disconnect: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
}));
const banks = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("@/lib/security", async (original) => ({ ...(await original<object>()), checkSecurity: mocks.checkSecurity, disconnectEverything: mocks.disconnectEverything, getServices: mocks.getServices }));
vi.mock("@/lib/updater", () => ({ setUpdateSearch: mocks.setUpdateSearch }));
vi.mock("@/lib/sync/connect", () => ({ disconnect: mocks.disconnect }));
vi.mock("@/db/repositories/bankConnections", () => ({ listBankConnections: () => Promise.resolve(banks.list) }));
vi.mock("sonner", () => ({ toast: { warning: mocks.warning, success: mocks.success, error: vi.fn() } }));

const bank = (change: Partial<BankConnectionWithAccounts>): Partial<BankConnectionWithAccounts> => ({
  id: 1,
  provider: "enable_banking",
  name: "DKB",
  status: "active",
  valid_until: "2027-05-01T00:00:00Z",
  last_sync_at: null,
  last_error: null,
  accounts: [],
  ...change,
});
const fine: SecurityReport = { encrypted: true, intact: true, backup: { name: "a.db", readable: true }, copy: null, scalable: "/usr/local/bin/sc" };

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SecurityStatus />
        <ExternalConnections />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  banks.list = [];
  mocks.checkSecurity.mockResolvedValue(fine);
  mocks.getServices.mockResolvedValue({ quotes: null, updates: false });
  mocks.disconnectEverything.mockResolvedValue([]);
  mocks.disconnect.mockResolvedValue(true);
});

it("prüft beim Öffnen und auf Wunsch noch einmal", async () => {
  show();
  expect(screen.getByText(/prüft Datenbank und Sicherungen/)).toBeInTheDocument();
  expect(await screen.findByText("Deine Datenbank ist verschlüsselt. Die letzte Sicherung ist vollständig lesbar.")).toBeInTheDocument();
  expect(mocks.checkSecurity).toHaveBeenCalledOnce();

  mocks.checkSecurity.mockRejectedValue(new Error("gesperrt"));
  fireEvent.click(screen.getByRole("button", { name: "Noch einmal prüfen" }));
  // Nach einem Fehler darf kein altes „verschlüsselt“ stehen bleiben.
  expect(await screen.findByText(/Die Prüfung hat nicht geklappt/)).toBeInTheDocument();
  expect(screen.queryByText(/ist verschlüsselt/)).not.toBeInTheDocument();
});

it("sagt ohne Verbindungen, dass nichts von selbst ins Internet geht", async () => {
  show();
  expect(await screen.findByText(/fragt Thesarium von selbst nichts im Internet ab/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Alle trennen" })).not.toBeInTheDocument();
});

it("nennt zu jeder Bank Weg, Rechte und Ablauf", async () => {
  banks.list = [bank({}), bank({ id: 2, name: "Depot", provider: "scalable", valid_until: null, status: "expired" })];
  show();
  expect(await screen.findByText(/Über Enable Banking · nur lesen · .* · freigegeben bis 01\.05\.2027/)).toBeInTheDocument();
  expect(screen.getByText(/Über das Programm von Scalable · nur lesen · .* · Freigabe abgelaufen/)).toBeInTheDocument();
});

it("trennt alles erst nach einer Rückfrage und sagt, welche Freigabe weitergilt", async () => {
  banks.list = [bank({})];
  mocks.disconnectEverything.mockResolvedValue(["DKB"]);
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Alle trennen" }));
  expect(mocks.disconnectEverything).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Alle trennen" }));
  await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith(expect.stringContaining("DKB"), expect.anything()));
  expect(mocks.success).not.toHaveBeenCalled();
});

it("schaltet die Suche nach Updates direkt um, ohne die Prüfung zu wiederholen", async () => {
  show();
  fireEvent.click(await screen.findByRole("switch", { name: "Updates und Händlerliste" }));
  await waitFor(() => expect(mocks.setUpdateSearch).toHaveBeenCalledWith(true));
  await waitFor(() => expect(mocks.getServices).toHaveBeenCalledTimes(2));
  expect(mocks.checkSecurity).toHaveBeenCalledOnce();
});
