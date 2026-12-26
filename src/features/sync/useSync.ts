import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listBankConnections, type BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import { showErrorToast } from "@/lib/errorToast";
import { AppError } from "@/lib/errors";
import { getSyncSchedule, runAutoSync, syncConnection, type InteractiveLogin, type SyncResult } from "@/lib/sync/engine";
import { needsPin, toSyncError, type SyncErrorCode } from "@/lib/sync/types";
import { askForChoice, askForPin, askForTan, useSyncStore } from "@/stores/syncStore";

export function useBankConnections() {
  return useQuery({ queryKey: ["bank-connections"], queryFn: listBankConnections });
}

export function useSyncSchedule() {
  return useQuery({ queryKey: ["sync-schedule"], queryFn: getSyncSchedule });
}

/** Übersetzt einen Fehlercode in eine Erklärung samt nächstem Schritt. */
export function useSyncErrorText() {
  const { t } = useTranslation("sync");
  return useCallback((code: SyncErrorCode) => t(`errors.${code}`), [t]);
}

/** `last_error` beginnt mit dem Code, dahinter steht die technische Meldung. */
export function parseLastError(lastError: string | null): { code: SyncErrorCode; detail: string | null } | null {
  if (!lastError) return null;
  const [code, ...rest] = lastError.split(": ");
  return { code: code as SyncErrorCode, detail: rest.join(": ") || null };
}

export function useSyncActions() {
  const { t } = useTranslation("sync");
  const queryClient = useQueryClient();
  const errorText = useSyncErrorText();
  const setRunning = useSyncStore((s) => s.setRunning);

  /** Ein Abruf kann Konten, Buchungen, Verträge und Auswertungen ändern: alles neu laden. */
  const reload = useCallback(() => queryClient.invalidateQueries(), [queryClient]);

  const showError = useCallback(
    (e: unknown) => {
      const error = toSyncError(e);
      if (error.code === "login_cancelled") return;
      showErrorToast(new AppError(errorText(error.code), error.technicalDetail));
    },
    [errorText],
  );

  const report = useCallback(
    (results: SyncResult[]) => {
      const failed = results.filter((r) => r.error);
      // Eine abgelaufene Freigabe ist kein Fehler: Banner und Liste führen direkt zur neuen Anmeldung.
      for (const r of failed) if (!r.error?.needsReconnect) showError(r.error);
      const count = results.reduce((sum, r) => sum + r.transactionsNew + r.depotTransactionsNew, 0);
      if (failed.length < results.length) toast.success(count > 0 ? t("result.new", { count }) : t("result.nothingNew"));
    },
    [showError, t],
  );

  const run = useCallback(
    async (connectionId: number, login: InteractiveLogin | null) => {
      setRunning(connectionId, true);
      try {
        return await syncConnection(connectionId, login);
      } finally {
        setRunning(connectionId, false);
      }
    },
    [setRunning],
  );

  /** Ruft Verbindungen nacheinander ab, wo nötig nach der PIN. */
  const sync = useCallback(
    async (connections: BankConnectionWithAccounts[]) => {
      const results: SyncResult[] = [];
      for (const connection of connections) {
        let login: InteractiveLogin | null = null;
        if (needsPin(connection.provider)) {
          const pin = await askForPin(connection.name);
          if (!pin) continue;
          login = { pin, onTan: askForTan, onChoice: askForChoice };
        }
        const result = await run(connection.id, login);
        if (result) results.push(result);
      }
      await reload();
      if (results.length > 0) report(results);
    },
    [reload, report, run],
  );

  /** Fällige Verbindungen und Kurse, ohne Fenster und Rückfragen. */
  const syncInBackground = useCallback(async () => {
    const { banks, pricesUpdated } = await runAutoSync();
    if (banks.length === 0 && pricesUpdated === 0) return;
    await reload();
    const count = banks.reduce((sum, r) => sum + r.transactionsNew + r.depotTransactionsNew, 0);
    if (count > 0) toast.success(t("result.new", { count }));
  }, [reload, t]);

  return { sync, run, report, reload, showError, syncInBackground };
}
