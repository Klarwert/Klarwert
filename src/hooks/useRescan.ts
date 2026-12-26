import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { showErrorToast } from "@/lib/errorToast";
import { rescanTransfersAndSavings } from "@/lib/pipeline";

/** Prüft alle Buchungen neu auf Umbuchungen und sagt, was sich dadurch geändert hat. */
export function useRescan() {
  const { t } = useTranslation("vermoegen");
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  /** `title`: was der Auslöser war, zum Beispiel „Max Mustermann eingetragen“ */
  async function rescan(title: string): Promise<void> {
    setBusy(true);
    try {
      const { transfersFound, contractsRemoved, ibansLearned } = await rescanTransfersAndSavings();
      await queryClient.invalidateQueries();
      const changes = [
        transfersFound > 0 && t("rescan.transfers", { count: transfersFound }),
        contractsRemoved > 0 && t("rescan.contracts", { count: contractsRemoved }),
        ibansLearned > 0 && t("rescan.ibans", { count: ibansLearned }),
      ].filter(Boolean);
      toast.success(title, { description: changes.length > 0 ? `${changes.join(", ")}.` : t("rescan.nothing") });
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }
  return { rescan, busy };
}
