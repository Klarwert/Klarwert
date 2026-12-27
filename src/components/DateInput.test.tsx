import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import i18n from "@/i18n";
import { DateInput } from "./DateInput";

afterEach(() => i18n.changeLanguage("de"));

const weekdays = () => [...document.querySelectorAll("thead th")].map((th) => th.textContent);

it("zeigt Monat und Wochentage auf Deutsch, die Woche beginnt am Montag", () => {
  render(<DateInput value="2026-12-24" onChange={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "24.12.2026" }));
  expect(screen.getByText("Dezember 2026")).toBeInTheDocument();
  expect(weekdays()[0]).toMatch(/^Mo/);
});

it("folgt der Sprache der App", async () => {
  await i18n.changeLanguage("en");
  render(<DateInput value="" onChange={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Choose a date" }));
  expect(weekdays()[0]).toMatch(/^Su/);
});
