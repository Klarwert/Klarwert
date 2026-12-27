import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { listAssets } from "@/db/repositories/assets";
import { listImportProfiles } from "@/db/repositories/importProfiles";
import "@/i18n";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { ImportWizard } from "./ImportWizard";

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
});

function open(options: Partial<Parameters<typeof ImportWizard>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ImportWizard assetId={null} newAccount={{ name: "Hausbank", type: "giro" }} onCompleted={vi.fn()} onClose={vi.fn()} {...options} />
    </QueryClientProvider>,
  );
}

function choose(name: string, lines: string[]) {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  fireEvent.change(input, { target: { files: [new File([lines.join("\n")], name)] } });
}

const transactions = async () =>
  (await getDb()).select<{ booking_date: string; counterparty: string; amount_cents: number }[]>(
    "select booking_date, counterparty, amount_cents from transactions order by booking_date",
  );

describe("Import eines Kontoauszugs", () => {
  it("bekannte Spalten: von der Datei direkt zur Vorschau und ins neue Konto", async () => {
    open();
    choose("umsaetze.csv", ["Buchungstag;Betrag;Empfänger;Verwendungszweck", "02.11.2026;-42,50;Supermarkt;Einkauf", "03.11.2026;2.750,10;Arbeitgeber GmbH;Gehalt"]);

    const start = await screen.findByRole("button", { name: "2 Buchungen importieren" });
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Heutiger Kontostand"), { target: { value: "5.000,00" } });
    expect(start).toBeEnabled();
    fireEvent.click(start);

    expect(await screen.findByText("2 neue Buchungen")).toBeInTheDocument();
    expect((await listAssets()).map((a) => [a.name, a.account_type])).toEqual([["Hausbank", "giro"]]);
    expect(await transactions()).toEqual([
      { booking_date: "2026-11-02", counterparty: "Supermarkt", amount_cents: -4250 },
      { booking_date: "2026-11-03", counterparty: "Arbeitgeber GmbH", amount_cents: 275010 },
    ]);
    // Was von selbst erkannt wird, braucht keine gespeicherte Zuordnung.
    expect((await listImportProfiles()).filter((p) => !p.is_builtin)).toHaveLength(0);
  });

  it("unbekannte Spalten: fragt nach und merkt sich die Zuordnung", async () => {
    open();
    choose("tagebuch.csv", ["Tag;Euro;Wer;Wofür genau", "02.11.2026;-42,50;Laden;Einkauf am Montag"]);
    expect(await screen.findByText("Was steht in welcher Spalte?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    expect(await screen.findByText("Stimmt das so?")).toBeInTheDocument();
    expect((await listImportProfiles()).filter((p) => !p.is_builtin).map((p) => p.name)).toEqual(["Hausbank (eigene Zuordnung)"]);
  });

  it("Kreditkarte ohne Minus: dreht das Vorzeichen um", async () => {
    open({ newAccount: { name: "Karte", type: "kreditkarte" } });
    choose("karte.csv", ["Datum;Beschreibung;Betrag", "02.11.2026;Supermarkt;42,50", "03.11.2026;Tankstelle;60,00"]);
    expect(await screen.findByRole("switch", { name: "Vorzeichen umdrehen" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Weiß ich gerade nicht" }));
    fireEvent.click(screen.getByRole("button", { name: "2 Buchungen importieren" }));
    await waitFor(async () => expect((await transactions()).map((r) => r.amount_cents)).toEqual([-4250, -6000]));
  });

  it("sagt bei falschen Dateien, was zu tun ist", async () => {
    open();
    choose("auszug.pdf", ["%PDF"]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Ein PDF kann Thesarium nicht lesen");
    choose("depot.csv", ["Datum;Typ;ISIN;Stück;Kurs", "02.11.2026;Kauf;IE00B4L5Y983;1;100,00"]);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("aus einem Depot"));
  });
});
