import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it } from "vitest";
import "@/i18n";
import { orderedRange, type DateRange } from "@/lib/periods";
import { usePeriodStore } from "@/stores/periodStore";
import { PeriodSwitcher } from "./PeriodSwitcher";

beforeEach(() => {
  usePeriodStore.getState().setType("transaktionen", "month");
  usePeriodStore.getState().setAnchorIso("transaktionen", "2026-11-15");
});

function Page({ start = null, fixedLabel }: { start?: DateRange | null; fixedLabel?: string }) {
  const [range, setRange] = useState(start);
  return (
    <>
      <PeriodSwitcher scope="transaktionen" range={range} onRangeChange={setRange} fixedLabel={fixedLabel} />
      <output>{range ? `${range.from}/${range.to}` : "keiner"}</output>
    </>
  );
}
const own = () => screen.getByRole("status").textContent;

it("beginnt beim gezeigten Monat, wenn man einen eigenen Zeitraum wählt", () => {
  render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "November 2026" }));
  expect(screen.getByLabelText("Von")).toHaveTextContent("01.11.2026");
  expect(screen.getByLabelText("Bis")).toHaveTextContent("30.11.2026");
  fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
  expect(own()).toBe("2026-11-01/2026-11-30");
});

it("zeigt den eigenen Zeitraum statt der Pfeile und hebt ihn mit einem Klick auf", () => {
  render(<Page start={{ from: "2026-10-05", to: "2026-12-10" }} />);
  expect(screen.getByRole("button", { name: "05.10.2026 – 10.12.2026" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vorheriger Zeitraum" })).toBeNull();
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Eigenen Zeitraum aufheben" }));
  expect(own()).toBe("keiner");
  expect(screen.getByRole("button", { name: "November 2026" })).toBeInTheDocument();
});

it("ein Klick auf Quartal beendet den eigenen Zeitraum", () => {
  render(<Page start={{ from: "2026-10-05", to: "2026-12-10" }} />);
  fireEvent.click(screen.getByRole("radio", { name: "Quartal" }));
  expect(own()).toBe("keiner");
  expect(screen.getByRole("button", { name: "Q4 2026" })).toBeInTheDocument();
});

it("lässt sich auch in einem Ausschnitt aus allen Jahren eingrenzen", () => {
  render(<Page fixedLabel="Gesamter Zeitraum" />);
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Gesamter Zeitraum" }));
  fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
  expect(own()).toMatch(/^\d{4}-01-01\/\d{4}-\d{2}-\d{2}$/);
});

it("bleibt auf anderen Seiten ohne eigenen Zeitraum", () => {
  render(<PeriodSwitcher scope="transaktionen" />);
  expect(screen.queryByRole("button", { name: "November 2026" })).toBeNull();
  expect(screen.getByText("November 2026")).toBeInTheDocument();
});

it("dreht vertauschte Tage um", () => {
  expect(orderedRange({ from: "2026-12-10", to: "2026-10-05" })).toEqual({ from: "2026-10-05", to: "2026-12-10" });
});
