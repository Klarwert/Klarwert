import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { saveQuoteSettings } from "@/lib/quotes";
import { showErrorToast } from "@/lib/errorToast";

/** Kursabruf geht an einen fremden Dienst, deshalb nur nach ausdrücklicher Zustimmung. */
export function QuoteConsent({ onEnabled }: { onEnabled: () => void }) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  async function handleEnable() {
    try {
      await saveQuoteSettings({ enabled: true, providerId: "yahoo", privacyAccepted: true, directoryAccepted: true });
      await queryClient.invalidateQueries({ queryKey: ["quote-settings"] });
      onEnabled();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <section className="flex flex-wrap items-center gap-4 card p-4">
      <div className="min-w-[280px] flex-1">
        <h2 className="text-sm font-semibold text-ink">{t("consent.title")}</h2>
        <p className="mt-1 text-sm text-subtle">{t("consent.description")}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setDismissed(true)}>
          {t("consent.later")}
        </Button>
        <Button onClick={() => void handleEnable()}>{t("consent.enable")}</Button>
      </div>
    </section>
  );
}
