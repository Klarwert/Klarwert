import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { DepotPosition } from "@/db/types";
import { buildReport } from "@/lib/portfolio/report";
import { AiExportDialog } from "./AiExportDialog";

const position = { id: 1, asset_id: 1, isin: "ETF", name: "Welt-ETF", shares_amount: "10", purchase_price_cents: 10_000 } as DepotPosition;
const prices = new Map([["ETF", [{ date: "2026-01-02", cents: 10_000 }, { date: "2026-12-23", cents: 15_000 }]]]);
const report = buildReport({ positions: [position], transactions: [], prices, securities: new Map(), benchmarkIsin: "", period: "max", today: "2026-12-24" });
const plan = (assetId: number, name: string) => ({ id: assetId, asset_id: assetId, isin: name, name, amount_cents: 5_000, fee_cents: 0, interval_months: 1, start_date: "2026-01-01" });

vi.mock("@/db/repositories/portfolio", () => ({ loadPortfolioReport: () => Promise.resolve(report) }));
vi.mock("@/db/repositories/exposure", () => ({ loadExposures: () => Promise.resolve(new Map()) }));
vi.mock("@/db/repositories/portfolioPlanning", () => ({
  listTargets: () => Promise.resolve([]),
  listSavingsPlans: () => Promise.resolve([plan(1, "Mein Plan"), plan(2, "Plan im anderen Depot")]),
}));

it("kopiert genau den gezeigten Text, Beträge erst nach dem Einschalten", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  const onClose = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><AiExportDialog depotIds={[1]} onClose={onClose} /></QueryClientProvider>);

  const preview = screen.getByLabelText("Genau das wird kopiert");
  await waitFor(() => expect(preview.textContent).toContain("Welt-ETF"));
  expect(preview.textContent).not.toContain("€");
  expect(preview.textContent).toContain("Mein Plan");
  expect(preview.textContent).not.toContain("Plan im anderen Depot");

  fireEvent.click(screen.getByRole("switch"));
  expect(preview.textContent).toContain("1.500,00 €");
  fireEvent.click(screen.getByRole("button", { name: "Was spricht gegen meinen Plan?" }));
  fireEvent.change(screen.getByLabelText("Eigene Frage"), { target: { value: " Reicht das für ein Haus? " } });
  expect(preview.textContent).toContain("2. Was spricht gegen meinen Plan?\n3. Reicht das für ein Haus?");

  fireEvent.click(screen.getByRole("button", { name: "Kopieren" }));
  expect(writeText).toHaveBeenCalledWith(preview.textContent);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});
