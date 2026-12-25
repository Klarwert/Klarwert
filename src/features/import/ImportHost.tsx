import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BrokerImportDialog } from "@/features/sync/BrokerImportDialog";
import { showErrorToast } from "@/lib/errorToast";
import { useImportStore } from "@/stores/importStore";
import { ImportDialog } from "./ImportDialog";
import { ImportWizard } from "./ImportWizard";
import { useFileImport } from "./useFileImport";

/** Nimmt Dateien überall im Fenster entgegen und fragt nacheinander nach, wo etwas unklar ist. */
export function ImportHost() {
  const { t } = useTranslation("app");
  const queryClient = useQueryClient();
  const { dialogOpen, queue, next } = useImportStore();
  const { receiveFiles } = useFileImport();
  const [dragging, setDragging] = useState(false);
  const current = queue[0];

  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    // Offene Fenster haben eine eigene Ablagefläche.
    const blocked = () => document.querySelector("[role=dialog]") !== null;
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(!blocked());
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      setDragging(false);
      if (e.defaultPrevented) return;
      // Ohne das öffnet der Browser die Datei anstelle der App.
      e.preventDefault();
      if (!blocked()) void receiveFiles([...(e.dataTransfer?.files ?? [])]).catch((error: unknown) => showErrorToast(error instanceof Error ? error : String(error)));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [receiveFiles]);

  return (
    <>
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex flex-col items-center justify-center gap-3 rounded-[28px] border-2 border-dashed border-brand bg-canvas/85 backdrop-blur-sm">
          <FileUp className="size-8 text-brand" />
          <p className="text-lg font-semibold text-ink">{t("import.auto.dropAnywhere")}</p>
        </div>
      )}
      {dialogOpen && !current && <ImportDialog />}
      {current?.kind === "depot" && <BrokerImportDialog key={current.key.name + current.key.modifiedMs} files={[current.file]} fileKey={current.key} onClose={next} />}
      {current?.kind === "account" && (
        <ImportWizard
          key={current.key.name + current.key.modifiedMs}
          assetId={null}
          file={current.file}
          fileKey={current.key}
          onCompleted={() => void queryClient.invalidateQueries()}
          onClose={next}
        />
      )}
    </>
  );
}
