import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { markNotificationRead } from "@/db/repositories/notifications";
import type { NotificationItem, NotificationType } from "@/db/types";
import { useImportStore } from "@/stores/importStore";
import { useNavigationStore, type PageKey } from "@/stores/navigationStore";
import { useUiStore } from "@/stores/uiStore";

const PAGES: Partial<Record<NotificationType, PageKey>> = {
  balance_mismatch: "vermoegen",
  contract_detected: "vertraege",
  price_change: "vertraege",
  contract_ended: "vertraege",
  budget_80: "budgets",
  budget_exceeded: "budgets",
  sparzweck_reached: "sammlungen",
};

/** Führt von einer Meldung direkt dorthin, wo sie sich erledigen lässt. Wer sie öffnet, hat sie gelesen. */
export function useOpenNotification(): (item: NotificationItem) => void {
  const { t } = useTranslation("uebersicht");
  const queryClient = useQueryClient();
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const openImport = useImportStore((s) => s.setDialogOpen);
  const { setOwnAccountsOpen, setContractId } = useUiStore.getState();

  async function markRead(id: number) {
    await markNotificationRead(id);
    await Promise.all([["notifications"], ["notifications-unread"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  }

  return (item) => {
    if (!item.is_read) void markRead(item.id);
    switch (item.type) {
      case "transfer_detected":
        return openTransactions({ label: t("news.suggested"), scope: { suggestedTransfers: true } });
      case "own_account_suggestion":
        return setOwnAccountsOpen(true);
      case "import_reminder":
      case "import_failed":
        return openImport(true);
      case "price_change":
      case "contract_ended":
        setContractId(item.ref_id);
    }
    navigate(PAGES[item.type] ?? "uebersicht");
  };
}
