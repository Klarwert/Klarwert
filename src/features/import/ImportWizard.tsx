import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatEur } from "@/lib/money";
import { AccountsStep } from "./components/AccountsStep";
import { ColumnsStep } from "./components/ColumnsStep";
import { FileStep } from "./components/FileStep";
import { HeaderStep } from "./components/HeaderStep";
import { PreviewStep } from "./components/PreviewStep";
import { ProgressStep } from "./components/ProgressStep";
import { ResultStep } from "./components/ResultStep";
import { useImportWizard, type ImportWizardOptions } from "./useImportWizard";

interface ImportWizardProps extends ImportWizardOptions {
  /** In einer Anleitung schon gewählte Datei */
  file?: File;
  /** Öffnet die Anleitungen, wie man an die Datei kommt */
  onShowGuides?: () => void;
}

/** Kontoauszug einlesen: Datei wählen, Vorschau prüfen, fertig. Nachgefragt wird nur, was unklar ist. */
export function ImportWizard({ file, onShowGuides, ...options }: ImportWizardProps) {
  const wizard = useImportWizard(options);
  const { t, step, busy, selectFile } = wizard;
  const { onClose } = options;

  const startedWith = useRef<File | null>(null);
  useEffect(() => {
    if (!file || startedWith.current === file) return;
    startedWith.current = file;
    selectFile(file);
  }, [file, selectFile]);

  const failed = wizard.result?.status === "failed";

  return (
    <Dialog open onOpenChange={(open) => !open && step !== "progress" && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-[860px] flex-col gap-0 p-0">
        <DialogHeader className="shrink-0 px-6 pb-3 pt-5">
          <DialogTitle>{t(`import.steps.${step}.title`)}</DialogTitle>
          <DialogDescription className={step === "progress" || step === "result" ? "sr-only" : undefined}>{t(`import.steps.${step}.description`)}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
          {step === "file" && <FileStep wizard={wizard} onShowGuides={onShowGuides} />}
          {step === "header" && <HeaderStep wizard={wizard} />}
          {step === "columns" && <ColumnsStep wizard={wizard} />}
          {step === "accounts" && <AccountsStep wizard={wizard} />}
          {step === "preview" && <PreviewStep wizard={wizard} />}
          {step === "progress" && <ProgressStep wizard={wizard} />}
          {step === "result" && <ResultStep wizard={wizard} />}
        </div>

        {step !== "progress" && step !== "file" && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-6 py-4">
            {step !== "result" && (
              <Button variant="ghost" disabled={busy} onClick={() => wizard.setStep("file")}>
                {t("import.file.otherFile")}
              </Button>
            )}
            {step === "columns" && (
              <Button disabled={busy || !wizard.canConfirmColumns} onClick={wizard.confirmColumns}>
                {options.editFormatOnly ? t("common.save") : t("import.next")}
              </Button>
            )}
            {step === "accounts" && (
              <Button disabled={busy || !wizard.canConfirmAccounts} onClick={wizard.confirmAccounts}>
                {t("import.next")}
              </Button>
            )}
            {step === "preview" && (
              <Button disabled={busy || !wizard.canStart} onClick={wizard.start}>
                {busy && <Loader2 className="animate-spin" />}
                {t("import.preview.start", { count: wizard.preview?.parsed.length ?? 0 })}
              </Button>
            )}
            {step === "result" && failed && (
              <Button variant="ghost" onClick={() => wizard.setStep("file")}>
                {t("import.file.otherFile")}
              </Button>
            )}
            {step === "result" && <Button onClick={onClose}>{failed ? t("common.close") : t("import.result.done")}</Button>}
          </div>
        )}
      </DialogContent>

      <Dialog open={wizard.amountChanges !== null} onOpenChange={(open) => !open && wizard.setAmountChanges(null)}>
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t("import.changes.title")}</DialogTitle>
            <DialogDescription>{t("import.changes.description", { count: wizard.amountChanges?.length ?? 0 })}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[240px] space-y-1.5 overflow-y-auto text-sm">
            {wizard.amountChanges?.map((change, i) => (
              <li key={i} className="flex items-center justify-between gap-3">
                <span className="truncate text-ink">{change.counterparty}</span>
                <span className="num shrink-0 text-subtle">
                  {formatEur(change.oldAmountCents)} → {formatEur(change.newAmountCents)}
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="ghost" onClick={() => wizard.runNow(false)}>
              {t("import.changes.keep")}
            </Button>
            <Button onClick={() => wizard.runNow(true)}>{t("import.changes.apply")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
