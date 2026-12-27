import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n";
import { createRule } from "@/db/repositories/rules";
import { updateTransaction, type TransactionWithTags } from "@/db/repositories/transactions";
import type { Category } from "@/db/types";
import { learnCategory } from "@/lib/learnCategory";
import { reevaluateAllRuleBasedTransactions } from "@/lib/pipeline";
import { AufraeumModus } from "./AufraeumModus";

const booking = (id: number, counterparty: string, purpose: string | null = null) => ({ id, asset_id: 1, booking_date: "2026-12-01", amount_cents: -2_000 - id, counterparty, purpose, real_payee: null }) as TransactionWithTags;
const household = { id: 5, name: "Haushaltsbedarf", parent_id: null, direction: "ausgabe", sort_order: 1, is_system: 0, is_hidden: 0, template_key: null } as unknown as Category;

vi.mock("@/db/repositories/transactions", () => ({
  listTransactions: () => Promise.resolve([booking(1, "Zalando SE"), booking(2, "PayPal (Europe) S.a.r.l.", "Ihr Einkauf bei Zalando SE"), booking(3, "ZALANDO SE")]),
  updateTransaction: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/db/repositories/rules", () => ({ createRule: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/lib/learnCategory", () => ({ canLearnFrom: () => true, learnCategory: vi.fn(() => Promise.resolve("Zalando SE")) }));
vi.mock("@/lib/pipeline", () => ({ reevaluateAllRuleBasedTransactions: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/pipeline/suggest-category", () => ({ suggestCategory: () => Promise.resolve(null) }));
vi.mock("@/hooks/useCategories", async (original) => ({ ...(await original<typeof import("@/hooks/useCategories")>()), useCategories: () => ({ data: [household] }) }));

// jsdom kennt beides nicht, die Auswahlliste braucht es.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};

it("hält nur für eine Regel fest, was sie auch trifft: Der Kauf über PayPal zählt als eigene Wahl", async () => {
  render(<QueryClientProvider client={new QueryClient()}><AufraeumModus open dateFrom={undefined} dateTo={undefined} onOpenChange={() => {}} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: "Haushaltsbedarf" }));

  await waitFor(() => expect(createRule).toHaveBeenCalledTimes(1));
  expect(vi.mocked(updateTransaction).mock.calls).toEqual([
    [1, { category_id: 5, categorization_source: "rule" }],
    [2, { category_id: 5, categorization_source: "manual" }],
    [3, { category_id: 5, categorization_source: "rule" }],
  ]);
  expect(vi.mocked(createRule).mock.calls[0][0]).toEqual([{ field: "counterparty", operator: "contains", value: "Zalando SE" }]);
  expect(vi.mocked(learnCategory).mock.calls).toEqual([[expect.objectContaining({ id: 2 }), 5]]);

  // Die neue Regel gilt danach auch für Buchungen außerhalb des gewählten Zeitraums.
  expect(reevaluateAllRuleBasedTransactions).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Fertig" }));
  expect(reevaluateAllRuleBasedTransactions).toHaveBeenCalledOnce();
});
