import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { showErrorToast } from "@/lib/errorToast";
import type { ReportPosition } from "@/lib/portfolio/report";
import { saveQuoteSettings, type QuoteSettings } from "@/lib/quotes";

interface Props {
  positions: ReportPosition[];
  settings: QuoteSettings;
  onLoad: () => Promise<void>;
  onSelect: (isin: string) => void;
}

/** Wertpapiere ohne Kurs zählen mit ihrem Einstand. Das soll niemand erst an falschen Summen merken. */
export function MissingPrices({ positions, settings, onLoad, onSelect }: Props) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const missing = positions.filter((p) => p.priceCents === null && !p.isin.startsWith("XX"));
  if (missing.length === 0 || settings.providerId !== "yahoo") return null;

  async function lookUp() {
    setBusy(true);
    try {
      await saveQuoteSettings({ ...settings, directoryAccepted: true });
      await queryClient.invalidateQueries({ queryKey: ["quote-settings"] });
      await onLoad();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card flex flex-wrap items-center gap-4 p-4">
      <div className="min-w-[280px] flex-1">
        <h2 className="text-sm font-semibold text-ink">{t("missing.title", { count: missing.length })}</h2>
        <p className="mt-1 text-sm text-subtle">{t(settings.directoryAccepted ? "missing.manual" : "missing.directory")}</p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {missing.map((p) => (
            <li key={p.isin}>
              <button type="button" className="rounded-pill bg-fill px-2.5 py-1 text-xs text-ink hover:bg-accent" onClick={() => onSelect(p.isin)}>
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {!settings.directoryAccepted && (
        <Button disabled={busy} onClick={() => void lookUp()}>
          {busy && <Loader2 className="animate-spin" />}
          {t("missing.lookUp")}
        </Button>
      )}
    </section>
  );
}
