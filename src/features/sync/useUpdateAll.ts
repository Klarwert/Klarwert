import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { listBankConnections } from "@/db/repositories/bankConnections";
import { getSetting } from "@/db/repositories/settings";
import { useFileImport } from "@/features/import/useFileImport";
import { showErrorToast } from "@/lib/errorToast";
import { getQuoteSettings, refreshPrices } from "@/lib/quotes";
import { needsPin } from "@/lib/sync/types";
import { useImportStore } from "@/stores/importStore";
import { useSyncStore } from "@/stores/syncStore";
import { needsAttention, renewTarget } from "./ConnectionList";
import { useSyncActions } from "./useSync";

const isToday = (iso: string | null) => iso !== null && new Date(iso).toDateString() === new Date().toDateString();

/** Holt auf Knopfdruck alles, was eingerichtet ist. Ist noch nichts eingerichtet, zeigt Thesarium, was geht. */
export function useUpdateAll(): () => Promise<void> {
  const { t } = useTranslation("sync");
  const { sync, reload } = useSyncActions();
  const { scanInBackground } = useFileImport();
  const openImport = useImportStore((s) => s.setDialogOpen);
  const setUpdating = useSyncStore((s) => s.setUpdating);
  const requestRenewals = useSyncStore((s) => s.requestRenewals);

  return useCallback(async () => {
    const [connections, quotes, folder] = await Promise.all([listBankConnections(), getQuoteSettings(), getSetting("import_watch")]);
    setUpdating(true);
    try {
      if (connections.length === 0 && !quotes.enabled) {
        if (folder !== "off") await scanInBackground();
        openImport(true);
        return;
      }
      const ready = connections.filter((c) => c.status !== "expired");
      // comdirect und FinTS wollen jedes Mal PIN und TAN. Einmal am Tag genügt, öfter geht es in der Liste der Verbindungen.
      const banks = [...ready.filter((c) => !needsPin(c.provider)), ...ready.filter((c) => needsPin(c.provider) && !isToday(c.last_sync_at))];
      if (banks.length > 0) await sync(banks);
      const prices = await refreshPrices(true);
      await scanInBackground();
      await reload();
      if (prices.resumeAt) toast.info(t("result.pricesPaused"));
      else if (prices.updated === 0 && prices.failed.length > 0) showErrorToast(t("result.pricesFailed"));
      else if (banks.length === 0) toast.success(t("result.upToDate"));
      const after = await listBankConnections();
      const expired = after.filter((c) => c.status === "expired");
      if (expired.length > 0) requestRenewals(expired.map(renewTarget));
      else if (after.some(needsAttention)) openImport(true);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setUpdating(false);
    }
  }, [openImport, reload, requestRenewals, scanInBackground, setUpdating, sync, t]);
}
