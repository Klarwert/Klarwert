import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { ImportFileKey, ImportFileResult } from "@/db/repositories/importFiles";
import { showErrorToast } from "@/lib/errorToast";
import { importAndRecord, importPaypalReport } from "@/lib/import/autoImport";
import { scanImportFolder } from "@/lib/import/importFolder";
import { refreshPrices } from "@/lib/quotes";
import { useImportStore, type OpenFile } from "@/stores/importStore";

export const manualKey = (file: File): ImportFileKey => ({ folder: "manual", name: file.name, size: file.size, modifiedMs: file.lastModified });

/** Ein Weg für alle Dateien, egal ob abgelegt, ausgewählt oder im Importordner gefunden. */
export function useFileImport() {
  const { t } = useTranslation("app");
  const queryClient = useQueryClient();
  const enqueue = useImportStore((s) => s.enqueue);

  const finish = useCallback(
    async (results: ImportFileResult[], paypalFile?: OpenFile) => {
      if (results.length === 0) return;
      await queryClient.invalidateQueries();
      const reports = results.filter((r) => r.reason === "paypal");
      if (reports.length > 0) {
        const count = reports.reduce((sum, r) => sum + r.rowsKnown, 0);
        toast.success(count > 0 ? t("import.auto.paypal", { count }) : t("import.auto.paypalNone"), {
          duration: 10_000,
          action: paypalFile && { label: t("import.auto.paypalAccount"), onClick: () => enqueue([paypalFile]) },
        });
      }
      const done = results.filter((r) => r.status === "imported" && r.reason !== "paypal");
      if (done.length > 0) {
        const count = done.reduce((sum, r) => sum + r.rowsNew, 0);
        toast.success(count > 0 ? t("import.auto.new", { count }) : t("import.auto.nothingNew"));
      }
      if (done.some((r) => r.kind === "depot") && (await refreshPrices(true)).updated > 0) await queryClient.invalidateQueries();
    },
    [enqueue, queryClient, t],
  );

  /** Bericht von PayPal: nennt den Buchungen der Bank ihren Laden. Liefert false, wenn er ein eigenes Konto werden soll. */
  const receivePaypal = useCallback(
    async (file: File): Promise<boolean> => {
      const key = manualKey(file);
      const result = await importPaypalReport(file, key);
      if (result) await finish([result], { file, key, kind: "account" });
      return result !== null;
    },
    [finish],
  );

  /** Ausgewählte oder abgelegte Dateien: erkennen, einlesen, nur bei Unklarheit nachfragen. */
  const receiveFiles = useCallback(
    async (files: File[]) => {
      const results: ImportFileResult[] = [];
      const open: OpenFile[] = [];
      let paypalFile: OpenFile | undefined;
      for (const file of files) {
        const key = manualKey(file);
        const result = await importAndRecord(file, key);
        results.push(result);
        if (result.reason === "paypal") paypalFile = { file, key, kind: "account" };
        if (result.status === "waiting") open.push({ file, key, kind: result.kind ?? "account" });
        if (result.status === "failed") showErrorToast(`${file.name}: ${t(`import.auto.reason.${result.reason ?? "error"}`)}`);
      }
      await finish(results, paypalFile);
      if (open.length > 0) enqueue(open);
    },
    [enqueue, finish, t],
  );

  /** Im Hintergrund: Wartende Dateien erscheinen auf der Übersicht statt als Fenster. */
  const scanInBackground = useCallback(async () => {
    const { imported, waiting } = await scanImportFolder();
    await finish(imported);
    if (waiting > 0) {
      await queryClient.invalidateQueries({ queryKey: ["import-files"] });
      if (useImportStore.getState().dialogOpen) return;
      toast.info(t("import.auto.waiting", { count: waiting }), {
        action: { label: t("import.auto.show"), onClick: () => useImportStore.getState().setDialogOpen(true) },
      });
    }
  }, [finish, queryClient, t]);

  return { receiveFiles, receivePaypal, scanInBackground };
}
