import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/i18n";
import { loadCalculatorMemory } from "@/lib/calculatorMemory";
import { RechnerPage } from "./RechnerPage";
import { pickInputs } from "./useInputs";

vi.mock("@/hooks/usePersons", () => ({ usePersons: () => ({ data: [] }) }));

const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("@/db/repositories/settings", () => ({ setSetting: (key: string, value: string) => Promise.resolve(void saved.set(key, value)) }));

/** Speicher der Oberfläche, wie ihn 0.2.1 benutzt hat */
const old = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => old.get(k) ?? null, removeItem: (k: string) => void old.delete(k) });

vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

const page = () => render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><RechnerPage /></TooltipProvider></QueryClientProvider>);

describe("Rechner", () => {
  beforeEach(async () => {
    old.clear();
    saved.clear();
    await loadCalculatorMemory({ calculator_inputs: "", calculator_scenarios: "" });
    await i18n.changeLanguage("de");
  });

  it("rechnet mit Nachkommastellen und Tausenderpunkten, wie man sie tippt", () => {
    page();
    fireEvent.click(screen.getByRole("radio", { name: "Zinseszins" }));
    const initial = screen.getByLabelText("Startkapital");
    fireEvent.change(initial, { target: { value: "20.000" } });
    fireEvent.blur(initial);
    expect((initial as HTMLInputElement).value).toBe("20.000,00");
    const before = document.body.textContent;
    fireEvent.change(screen.getByLabelText("Rendite pro Jahr"), { target: { value: "6,5" } });
    expect(document.body.textContent).not.toBe(before);
  });

  it("zeigt bei Mieten oder kaufen erst die Antwort und merkt sich die Eingaben", () => {
    const { unmount } = page();
    fireEvent.click(screen.getByRole("radio", { name: "Mieten oder kaufen" }));
    expect(screen.getByText(/Mieten bringt .* mehr/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Kaltmiete im Monat"), { target: { value: "3.000" } });
    expect(screen.getByText(/Kaufen bringt .* mehr/)).toBeTruthy();
    unmount();
    page();
    expect(screen.getByText(/Kaufen bringt .* mehr/)).toBeTruthy();
  });

  it("übersteht leere Felder und holt alte Speicherstände in die Datenbank", async () => {
    old.set("thesarium_rechner_persistent_inputs", JSON.stringify({ activeTab: "vermietung", rentalPrice: "", propCapitalTax: "26.375", rentalRent: 5 }));
    await loadCalculatorMemory({ calculator_inputs: "", calculator_scenarios: "" });
    expect(old.size).toBe(0);
    expect(saved.get("calculator_inputs")).toContain("vermietung");
    page();
    expect(screen.getByText(/Trage Kaufpreis und Miete ein/)).toBeTruthy();
    expect(pickInputs({ zinTaxRate: "0", text: "a" }, { zinTaxRate: "26.375", text: false })).toEqual({ zinTaxRate: "26,38", text: "a" });
  });
});
