import { useTranslation } from "react-i18next";
import type { NotificationItem, NotificationType } from "@/db/types";
import { useNavigationStore, type PageKey } from "@/stores/navigationStore";
import { useUiStore } from "@/stores/uiStore";

const PAGES: Partial<Record<NotificationType, PageKey>> = {
  import_reminder: "vermoegen",
  balance_mismatch: "vermoegen",
  import_failed: "vermoegen",
  own_account_suggestion: "vermoegen",
  contract_detected: "vertraege",
  price_change: "vertraege",
  contract_ended: "vertraege",
  budget_80: "budgets",
  budget_exceeded: "budgets",
  sparzweck_reached: "sammlungen",
};

const OWN_IBAN = "own_account_iban:";

/** Führt von einer Meldung direkt dorthin, wo sie sich erledigen lässt. */
export function useOpenNotification(): (item: NotificationItem) => void {
  const { t } = useTranslation("uebersicht");
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const requestOpenCreateAsset = useUiStore((s) => s.requestOpenCreateAsset);

  return (item) => {
    if (item.type === "transfer_detected") {
      openTransactions({ label: t("news.suggested"), scope: { suggestedTransfers: true } });
      return;
    }
    if (item.ref_table?.startsWith(OWN_IBAN)) requestOpenCreateAsset({ iban: item.ref_table.slice(OWN_IBAN.length), ibanLocked: true });
    navigate(PAGES[item.type] ?? "uebersicht");
  };
}
