import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

const openUrl = vi.hoisted(() => vi.fn((_url: string) => Promise.resolve()));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.2.3") }));

beforeEach(() => {
  openUrl.mockClear();
  // React meldet den Absturz zusätzlich in der Konsole.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

/** Der Text, der im öffentlichen Formular auf GitHub vorausgefüllt wäre. */
async function reportOf(error: Error): Promise<string> {
  const Broken = () => {
    throw error;
  };
  render(<ErrorBoundary><Broken /></ErrorBoundary>);
  fireEvent.click(screen.getByRole("button", { name: "Fehler melden" }));
  await waitFor(() => expect(openUrl).toHaveBeenCalled());
  return decodeURIComponent(openUrl.mock.calls[0][0]);
}

it("schreibt weder IBAN noch Namen in den öffentlichen Bericht", async () => {
  const report = await reportOf(new TypeError("Konto DE89370400440532013000 von Erika Mustermann fehlt"));
  expect(report).toContain("Fehler: TypeError");
  expect(report).toContain("weggelassen");
  expect(report).not.toMatch(/DE89|Erika|Mustermann/);
});

it("nennt eine harmlose Meldung im Wortlaut", async () => {
  expect(await reportOf(new TypeError("undefined is not a function"))).toContain("undefined is not a function");
});
